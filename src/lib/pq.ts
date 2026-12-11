import { ml_kem768 } from '@noble/post-quantum/ml-kem.js'
import { hkdf } from '@noble/hashes/hkdf.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex, concatBytes, hexToBytes } from '@noble/hashes/utils.js'
import * as nip44 from 'nostr-tools/nip44'

/**
 * Strato post-quantistico dei messaggi (ibrido).
 *
 * Fuori resta la busta NIP-17 di sempre (ECDH su secp256k1, NIP-44). Dentro, il contenuto è
 * cifrato una seconda volta con una chiave simmetrica nata da ML-KEM-768 (FIPS 203): per leggere
 * un messaggio bisogna rompere entrambi. Chi registra oggi il traffico dei relay per decifrarlo un
 * domani con un computer quantistico ("salva ora, decifra dopo") trova la curva ellittica rotta
 * ma il contenuto ancora chiuso.
 *
 * - Ogni chiave (di sessione, di gruppo, profilo) ha la sua coppia ML-KEM. Quella del profilo
 *   salvato nasce dal seme della cassaforte (uguale su tutti i dispositivi); le altre da un
 *   segreto casuale di questo dispositivo. Mai dalla chiave secp256k1, che Shor ricaverebbe.
 * - La chiave pubblica ML-KEM viaggia in un campo dei messaggi (`pqk`) finché l'altra persona
 *   non mostra di averla (ci scrive già cifrato).
 * - Chi scrive incapsula verso la chiave ML-KEM di chi riceve e allega il testo cifrato KEM a
 *   ogni messaggio: niente stato da sincronizzare, niente ordine da rispettare. Lo stesso
 *   incapsulamento si riusa per un po' (NIP-44 usa un nonce casuale a ogni messaggio).
 * - Le app senza questo strato (es. i bot dell'SDK) non pubblicano mai una chiave ML-KEM: con loro
 *   si resta sul formato di prima.
 */

export type KemKeys = { publicKey: Uint8Array; secretKey: Uint8Array }

const enc = new TextEncoder()
const SALT = enc.encode('duepassiqui pq v1')
const ROOT_KEY = 'duepassiqui.kemroot'
/** Ogni quanto si rifà l'incapsulamento verso la stessa persona. */
const REUSE_MS = 30 * 60_000

export { KEM_CT_BYTES, KEM_PK_BYTES, isB64Len } from './pqConst'

export const b64 = (u: Uint8Array) => {
  let s = ''
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000))
  return btoa(s)
}
export const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0))

// ---------- chiavi ML-KEM ----------

/** Segreto casuale di questo dispositivo, da cui nascono le chiavi ML-KEM delle chiavi non sincronizzate. */
function deviceRoot(): Uint8Array {
  try {
    const h = localStorage.getItem(ROOT_KEY)
    if (h && /^[0-9a-f]{64}$/.test(h)) return hexToBytes(h)
  } catch {
    /* storage bloccato: segreto solo per questa visita */
  }
  const r = crypto.getRandomValues(new Uint8Array(32))
  try {
    localStorage.setItem(ROOT_KEY, bytesToHex(r))
  } catch {
    /* idem */
  }
  return r
}
let memRoot: Uint8Array | null = null
const kemCache = new Map<string, KemKeys>()

/**
 * Coppia ML-KEM di una mia chiave (pubkey hex). `seed`: segreto sincronizzato da cui derivarla
 * (cassaforte); senza, nasce dal segreto di questo dispositivo.
 */
export function kemFor(pk: string, seed?: Uint8Array): KemKeys {
  const id = pk + (seed ? ':s' : '')
  let k = kemCache.get(id)
  if (!k) {
    const root = seed ?? (memRoot ??= deviceRoot())
    k = ml_kem768.keygen(hkdf(sha256, root, hexToBytes(pk), enc.encode('duepassiqui kem'), 64))
    kemCache.set(id, k)
  }
  return k
}

// ---------- messaggi ----------

/** Chiave del messaggio: legata al segreto KEM e a chi scrive / chi riceve. */
const msgKey = (ss: Uint8Array, from: string, to: string) => hkdf(sha256, ss, SALT, concatBytes(hexToBytes(from), hexToBytes(to)), 32)

type Out = { kem: string; c: string; key: Uint8Array; at: number }
const outCache = new Map<string, Out>()

/** Cifra `plain` (JSON del messaggio) per `to`, di cui conosco la chiave ML-KEM (base64). */
export function seal(plain: string, from: string, to: string, peerKem: string): { c: string; x: string } {
  const id = `${from}>${to}`
  let o = outCache.get(id)
  if (!o || o.kem !== peerKem || Date.now() - o.at > REUSE_MS) {
    const { cipherText, sharedSecret } = ml_kem768.encapsulate(unb64(peerKem))
    o = { kem: peerKem, c: b64(cipherText), key: msgKey(sharedSecret, from, to), at: Date.now() }
    sharedSecret.fill(0)
    outCache.set(id, o)
  }
  return { c: o.c, x: nip44.encrypt(plain, o.key) }
}

const inCache = new Map<string, Uint8Array>()

/** Apre un messaggio post-quantistico. null: non è per questa chiave ML-KEM (o è stato alterato). */
export function open(c: string, x: string, from: string, to: string, mine: KemKeys): string | null {
  const id = `${from}>${to}|${c}`
  let key = inCache.get(id)
  if (!key) {
    // ML-KEM non fallisce mai (rifiuto implicito): un segreto sbagliato si scopre al MAC qui sotto.
    const ss = ml_kem768.decapsulate(unb64(c), mine.secretKey)
    key = msgKey(ss, from, to)
    ss.fill(0)
  }
  try {
    const plain = nip44.decrypt(x, key)
    if (inCache.size > 300) inCache.delete(inCache.keys().next().value!)
    inCache.set(id, key)
    return plain
  } catch {
    return null
  }
}

/** Dimentica le chiavi in memoria (disattivazione). */
export function forgetPq() {
  outCache.clear()
  inCache.clear()
  kemCache.clear()
}
