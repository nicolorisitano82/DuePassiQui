/**
 * Chat segreta: un secondo strato di cifratura, sopra quello di ogni chat (NIP-17/NIP-44).
 *
 * Scambio delle chiavi (ibrido: per leggere bisogna rompere entrambi):
 *  - chi propone crea una coppia RSA-OAEP a 2048 bit e una ECDH P-256, usa e getta;
 *  - chi accetta crea la sua ECDH P-256 e un segreto casuale di 32 byte, che cifra con la
 *    chiave RSA di chi propone;
 *  - entrambi ricavano la chiave radice con HKDF-SHA256 da (segreto ECDH ‖ segreto RSA), legata a
 *    tutto lo scambio (id della chat segreta, chiavi delle due persone, chiavi pubbliche usa e getta).
 *
 * Ogni messaggio (testo, foto, video, vocali, posizione, reazioni, conferme) è cifrato con
 * AES-256-GCM con una chiave propria, ricavata da una catena che avanza a ogni messaggio
 * (HMAC-SHA256): le chiavi usate si cancellano, quindi chi ottenesse più tardi lo stato del
 * telefono non potrebbe leggere i messaggi passati. Le chiavi private sono generate non
 * estraibili e vivono solo in memoria: niente viene salvato sul dispositivo.
 *
 * Il codice di sicurezza (16 cifre) deriva dallo scambio: se è uguale sui due telefoni,
 * nessuno si è messo in mezzo.
 */

const enc = new TextEncoder()
const dec = new TextDecoder()

const RSA_BITS = 2048
const RSA_CT_BYTES = RSA_BITS / 8
const EC_PUB_BYTES = 65 // P-256 non compresso
/** Messaggi saltati (arrivati fuori ordine) di cui si tiene la chiave in attesa. */
const MAX_SKIP = 1_000

export const b64 = (u: Uint8Array) => {
  let s = ''
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000))
  return btoa(s)
}
export const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0))

const concat = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let o = 0
  for (const p of parts) {
    out.set(p, o)
    o += p.length
  }
  return out
}

/** Copia con un ArrayBuffer proprio (WebCrypto non accetta viste su buffer condivisi). */
const buf = (u: Uint8Array) => new Uint8Array(u) as Uint8Array<ArrayBuffer>

async function hkdf(ikm: Uint8Array, salt: Uint8Array, info: string, bytes = 32) {
  const k = await crypto.subtle.importKey('raw', buf(ikm), 'HKDF', false, ['deriveBits'])
  const bits = await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: buf(salt), info: enc.encode(info) }, k, bytes * 8)
  return new Uint8Array(bits)
}

async function hmac(key: Uint8Array, byte: number) {
  const k = await crypto.subtle.importKey('raw', buf(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return new Uint8Array(await crypto.subtle.sign('HMAC', k, new Uint8Array([byte])))
}

/** Un passo della catena: chiave del messaggio e chiave di catena successiva. */
async function step(ck: Uint8Array) {
  const mk = await hmac(ck, 1)
  const next = await hmac(ck, 2)
  ck.fill(0)
  return { mk, next }
}

// ---------- Scambio ----------

export type Offer = { ec: string; rsa: string }
export type Answer = { ec: string; ct: string }
export type OfferPriv = { ec: CryptoKey; rsa: CryptoKey }

/** Stato di una chat segreta stabilita (solo in memoria). */
export type Keys = {
  sid: string
  /** Etichette di direzione: chi propone invia con 'i2r', chi accetta con 'r2i'. */
  out: 'i2r' | 'r2i'
  sendCk: Uint8Array
  sendN: number
  recvCk: Uint8Array
  recvN: number
  skipped: Map<number, Uint8Array>
  code: string
}

const isB64Len = (s: unknown, bytes: number): s is string =>
  typeof s === 'string' && /^[A-Za-z0-9+/]+=*$/.test(s) && s.length === Math.ceil(bytes / 3) * 4

export const validOffer = (x: unknown): x is Offer => {
  const o = x as Offer
  return !!o && isB64Len(o.ec, EC_PUB_BYTES) && typeof o.rsa === 'string' && /^[A-Za-z0-9+/]+=*$/.test(o.rsa) && o.rsa.length < 600
}
export const validAnswer = (x: unknown): x is Answer => {
  const a = x as Answer
  return !!a && isB64Len(a.ec, EC_PUB_BYTES) && isB64Len(a.ct, RSA_CT_BYTES)
}

const genEc = () => crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']) as Promise<CryptoKeyPair>
const importEc = (raw: string) => crypto.subtle.importKey('raw', buf(unb64(raw)), { name: 'ECDH', namedCurve: 'P-256' }, false, [])
const ecdh = async (priv: CryptoKey, pubRaw: string) =>
  new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: await importEc(pubRaw) }, priv, 256))

/** Chi propone: chiavi usa e getta (RSA 2048 + ECDH P-256). */
export async function makeOffer(): Promise<{ offer: Offer; priv: OfferPriv }> {
  const [rsa, ec] = await Promise.all([
    crypto.subtle.generateKey(
      { name: 'RSA-OAEP', modulusLength: RSA_BITS, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
      false,
      ['encrypt', 'decrypt'],
    ) as Promise<CryptoKeyPair>,
    genEc(),
  ])
  const [rsaPub, ecPub] = await Promise.all([
    crypto.subtle.exportKey('spki', rsa.publicKey),
    crypto.subtle.exportKey('raw', ec.publicKey),
  ])
  return { offer: { ec: b64(new Uint8Array(ecPub)), rsa: b64(new Uint8Array(rsaPub)) }, priv: { ec: ec.privateKey, rsa: rsa.privateKey } }
}

/** La chiave RSA dell'altra persona, solo se davvero a 2048 bit (o più): niente chiavi deboli. */
async function importRsa(spki: string) {
  const k = await crypto.subtle.importKey('spki', buf(unb64(spki)), { name: 'RSA-OAEP', hash: 'SHA-256' }, false, ['encrypt'])
  if ((k.algorithm as RsaHashedKeyAlgorithm).modulusLength < RSA_BITS) throw new Error('weak key')
  return k
}

async function derive(sid: string, initiator: string, responder: string, offer: Offer, answer: Answer, ecShared: Uint8Array, secret: Uint8Array, out: Keys['out']): Promise<Keys> {
  const transcript = new Uint8Array(
    await crypto.subtle.digest('SHA-256', enc.encode(['dpq-secret-v1', sid, initiator, responder, offer.ec, offer.rsa, answer.ec, answer.ct].join('|'))),
  )
  const root = await hkdf(concat(ecShared, secret), transcript, 'dpq-secret-root')
  ecShared.fill(0)
  secret.fill(0)
  const [i2r, r2i, codeBytes] = await Promise.all([hkdf(root, transcript, 'i2r'), hkdf(root, transcript, 'r2i'), hkdf(root, transcript, 'code', 8)])
  root.fill(0)
  const code = Array.from({ length: 4 }, (_, i) => String(((codeBytes[i * 2] << 8) | codeBytes[i * 2 + 1]) % 10_000).padStart(4, '0')).join(' ')
  return {
    sid,
    out,
    sendCk: out === 'i2r' ? i2r : r2i,
    sendN: 0,
    recvCk: out === 'i2r' ? r2i : i2r,
    recvN: 0,
    skipped: new Map(),
    code,
  }
}

/** Chi accetta: risponde all'offerta e ha subito le chiavi. */
export async function acceptOffer(sid: string, initiator: string, responder: string, offer: Offer): Promise<{ answer: Answer; keys: Keys }> {
  const rsa = await importRsa(offer.rsa)
  const ec = await genEc()
  const secret = crypto.getRandomValues(new Uint8Array(32))
  const [ct, ecPub, shared] = await Promise.all([
    crypto.subtle.encrypt({ name: 'RSA-OAEP' }, rsa, buf(secret)),
    crypto.subtle.exportKey('raw', ec.publicKey),
    ecdh(ec.privateKey, offer.ec),
  ])
  const answer = { ec: b64(new Uint8Array(ecPub)), ct: b64(new Uint8Array(ct)) }
  return { answer, keys: await derive(sid, initiator, responder, offer, answer, shared, secret, 'r2i') }
}

/** Chi ha proposto: completa con la risposta. */
export async function finishOffer(sid: string, initiator: string, responder: string, offer: Offer, priv: OfferPriv, answer: Answer): Promise<Keys> {
  const [secret, shared] = await Promise.all([
    crypto.subtle.decrypt({ name: 'RSA-OAEP' }, priv.rsa, buf(unb64(answer.ct))).then((b) => new Uint8Array(b)),
    ecdh(priv.ec, answer.ec),
  ])
  if (secret.length !== 32) throw new Error('bad secret')
  return derive(sid, initiator, responder, offer, answer, shared, secret, 'i2r')
}

// ---------- Messaggi ----------

export type Sealed = { n: number; iv: string; ct: string }

/**
 * Riempimento a blocchi di 256 byte (fino a 4 KB, poi di 4 KB): dalla lunghezza del cifrato non si
 * capisce quanto è lungo un messaggio, né si distingue un "sta scrivendo" da una frase breve.
 * Il testo è JSON: gli spazi finali non cambiano il contenuto.
 */
function pad(plain: string) {
  const raw = enc.encode(plain)
  const block = raw.length < 4096 ? 256 : 4096
  const out = new Uint8Array(Math.ceil((raw.length + 1) / block) * block).fill(0x20)
  out.set(raw)
  return out
}

const aad = (sid: string, dir: string, n: number) => enc.encode(`${sid}|${dir}|${n}`)

async function aes(mk: Uint8Array, usage: 'encrypt' | 'decrypt') {
  const k = await crypto.subtle.importKey('raw', buf(mk), 'AES-GCM', false, [usage])
  mk.fill(0)
  return k
}

/** Cifra un messaggio con la prossima chiave della catena d'invio. Da chiamare in serie. */
export async function seal(keys: Keys, plain: string): Promise<Sealed> {
  const n = keys.sendN
  const { mk, next } = await step(keys.sendCk)
  keys.sendCk = next
  keys.sendN = n + 1
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: aad(keys.sid, keys.out, n) }, await aes(mk, 'encrypt'), pad(plain))
  return { n, iv: b64(iv), ct: b64(new Uint8Array(ct)) }
}

/**
 * Decifra un messaggio ricevuto (anche fuori ordine). Null se non è autentico, è già stato letto
 * o è troppo avanti. Da chiamare in serie.
 */
export async function open(keys: Keys, m: Sealed): Promise<string | null> {
  const dir = keys.out === 'i2r' ? 'r2i' : 'i2r'
  let mk: Uint8Array | undefined
  // Stato di prova: si conferma solo se il messaggio è autentico (un falso non fa avanzare la catena).
  let ck = keys.recvCk
  let n = keys.recvN
  const skipped: [number, Uint8Array][] = []
  if (m.n < keys.recvN) {
    mk = keys.skipped.get(m.n)
    if (!mk) return null
  } else {
    if (m.n - keys.recvN > MAX_SKIP) return null
    ck = new Uint8Array(ck)
    while (n <= m.n) {
      const s = await step(ck)
      ck = s.next
      if (n === m.n) mk = s.mk
      else skipped.push([n, s.mk])
      n++
    }
  }
  let plain: ArrayBuffer
  try {
    plain = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: buf(unb64(m.iv)), additionalData: aad(keys.sid, dir, m.n) },
      await aes(new Uint8Array(mk!), 'decrypt'),
      buf(unb64(m.ct)),
    )
  } catch {
    if (m.n >= keys.recvN) {
      ck.fill(0)
      skipped.forEach(([, k]) => k.fill(0))
    }
    return null
  }
  if (m.n < keys.recvN) {
    keys.skipped.get(m.n)?.fill(0)
    keys.skipped.delete(m.n)
  } else {
    keys.recvCk.fill(0)
    keys.recvCk = ck
    keys.recvN = n
    for (const [i, k] of skipped) keys.skipped.set(i, k)
    // Troppe chiavi in attesa: si dimenticano le più vecchie (quei messaggi non arriveranno più).
    for (const i of keys.skipped.keys()) {
      if (keys.skipped.size <= MAX_SKIP) break
      keys.skipped.get(i)!.fill(0)
      keys.skipped.delete(i)
    }
  }
  mk!.fill(0)
  return dec.decode(plain).trimEnd()
}

/** Cancella le chiavi (fine della chat segreta). */
export function wipe(keys: Keys) {
  keys.sendCk.fill(0)
  keys.recvCk.fill(0)
  keys.skipped.forEach((k) => k.fill(0))
  keys.skipped.clear()
}
