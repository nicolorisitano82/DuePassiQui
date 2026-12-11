import { useSyncExternalStore } from 'react'
import { SimplePool } from 'nostr-tools/pool'
import { finalizeEvent, getPublicKey, type Event } from 'nostr-tools/pure'
import * as nip44 from 'nostr-tools/nip44'
import { generateSeedWords, privateKeyFromSeedWords, validateWords } from 'nostr-tools/nip06'
import { mnemonicToSeedSync } from '@scure/bip39'
import { hkdf } from '@noble/hashes/hkdf.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js'
import { INBOX_POOL } from './config'

/**
 * Profilo salvato, senza server né account.
 *
 * - Una chiave "cassaforte" separata da quella che compare in zona: non viene mai pubblicata
 *   nella presenza, quindi non collega tra loro sessioni e luoghi.
 * - La chiave nasce da 12 parole (standard Nostr NIP-06) oppure dalla passkey del dispositivo
 *   (estensione PRF di WebAuthn), che il sistema sincronizza tra i propri dispositivi.
 * - Profilo, distanza, relay aggiunti, identità con reputazione, blocchi, filtri e attività
 *   seguite vengono cifrati e pubblicati come un unico evento sostituibile (kind 30078, NIP-78)
 *   sui relay delle chat. I relay vedono solo un blob.
 * - Resistente ai computer quantistici: dallo stesso seme (12 parole o passkey) nascono due
 *   chiavi indipendenti. Quella secp256k1 serve solo a firmare l'evento; i dati sono cifrati
 *   con una chiave simmetrica a 256 bit (ChaCha20 + HMAC-SHA256, il formato NIP-44 v2) mai
 *   pubblicata né ricavabile dalla prima. Chi un giorno rompesse la curva ellittica con
 *   l'algoritmo di Shor potrebbe solo firmare a nome della cassaforte, non leggerla.
 * - Su un altro dispositivo: stesse parole o stessa passkey → stessa chiave → si scarica e si
 *   decifra tutto.
 * - Due dispositivi: prima di sovrascrivere si guarda se sui relay c'è una versione più nuova
 *   salvata da un altro dispositivo; in quel caso si chiede quale tenere.
 */

const KIND_VAULT = 30078
const LOCAL_KEY = 'duepassiqui.vault'
const PRF_SALT = 'duepassiqui vault v1'
const SYNC_EVERY_MS = 20_000
const QUERY_MS = 6_000

/** Dati che seguono il profilo da un dispositivo all'altro (chiavi di localStorage). */
const SYNCED = ['duepassiqui.prefs', 'duepassiqui.identity', 'duepassiqui.blockmem', 'duepassiqui.trust', 'duepassiqui.follow', 'duepassiqui.contacts', 'duepassiqui.online'] as const

export type VaultMethod = 'phrase' | 'passkey'
type Local = { sk: string; ek: string; method: VaultMethod; words?: string; cred?: string; lastSync: number; hash: string; relays: number }

export type VaultState = {
  on: boolean
  method: VaultMethod | null
  hasWords: boolean
  lastSync: number // secondi (created_at dell'ultima versione salvata), 0 = mai
  relays: number // relay che hanno accettato l'ultimo salvataggio
  busy: boolean
  error: VaultError | null
  pending: boolean // c'è una versione più nuova salvata da un altro dispositivo
}
export type VaultError = 'offline' | 'notFound' | 'badWords' | 'noPasskey' | 'noPrf' | 'cancelled' | 'decrypt' | 'deleted'

class VaultFail extends Error {
  readonly code: VaultError
  constructor(code: VaultError) {
    super(code)
    this.code = code
  }
}

/** sk: firma (secp256k1, pubblica). ek: cifratura (simmetrica, mai pubblicata). Stesso seme, indipendenti. */
type Keys = { sk: Uint8Array; ek: Uint8Array }
const EK_INFO = new TextEncoder().encode('duepassiqui vault enc v2')
const keysOf = (l: Local): Keys => ({ sk: hexToBytes(l.sk), ek: hexToBytes(l.ek) })
const keysHex = (k: Keys) => ({ sk: bytesToHex(k.sk), ek: bytesToHex(k.ek) })

// ---------- stato locale ----------

function readLocal(): Local | null {
  try {
    const x = JSON.parse(localStorage.getItem(LOCAL_KEY) ?? 'null') as Partial<Local> | null
    const hex = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{64}$/.test(v)
    if (!x || !hex(x.sk) || !hex(x.ek)) return null
    if (x.method !== 'phrase' && x.method !== 'passkey') return null
    return {
      sk: x.sk,
      ek: x.ek,
      method: x.method,
      words: typeof x.words === 'string' ? x.words : undefined,
      cred: typeof x.cred === 'string' ? x.cred : undefined,
      lastSync: typeof x.lastSync === 'number' ? x.lastSync : 0,
      hash: typeof x.hash === 'string' ? x.hash : '',
      relays: typeof x.relays === 'number' ? x.relays : 0,
    }
  } catch {
    return null
  }
}
function writeLocal(v: Local | null) {
  try {
    if (v) localStorage.setItem(LOCAL_KEY, JSON.stringify(v))
    else localStorage.removeItem(LOCAL_KEY)
  } catch {
    /* storage bloccato: il profilo salvato resta solo per questa visita */
  }
}

let local = readLocal()
const fromLocal = (l: Local | null, extra: Partial<VaultState> = {}): VaultState => ({
  on: !!l,
  method: l?.method ?? null,
  hasWords: !!l?.words,
  lastSync: l?.lastSync ?? 0,
  relays: l?.relays ?? 0,
  busy: false,
  error: null,
  pending: false,
  ...extra,
})
let state: VaultState = fromLocal(local)
const listeners = new Set<() => void>()
function set(patch: Partial<VaultState>) {
  state = { ...state, ...patch }
  listeners.forEach((f) => f())
}
function saveLocal(l: Local | null) {
  local = l
  writeLocal(l)
  set({ on: !!l, method: l?.method ?? null, hasWords: !!l?.words, lastSync: l?.lastSync ?? 0, relays: l?.relays ?? 0 })
}

export function useVault() {
  return useSyncExternalStore(
    (f) => (listeners.add(f), () => listeners.delete(f)),
    () => state,
  )
}
export const vaultWords = () => local?.words ?? null
/** Chiave del profilo salvato (per i contatti): mai usata nella presenza. */
export const vaultKey = (): Uint8Array | null => (local ? hexToBytes(local.sk) : null)
/** Seme (sincronizzato, mai pubblicato) da cui nasce la chiave ML-KEM del profilo: uguale su tutti i dispositivi. */
export const vaultKemSeed = (): Uint8Array | null => (local ? hexToBytes(local.ek) : null)
let pubMemo: [string, string] | null = null
export function vaultPub(): string | null {
  if (!local) return null
  if (pubMemo?.[0] !== local.sk) pubMemo = [local.sk, getPublicKey(hexToBytes(local.sk))]
  return pubMemo[1]
}
/** Avvisa quando il profilo salvato si attiva, si scollega o cambia stato. */
export const subscribeVault = (f: () => void) => (listeners.add(f), () => void listeners.delete(f))

// ---------- dati ----------

type Snapshot = Record<string, unknown>

function snapshot(): Snapshot {
  const out: Snapshot = {}
  for (const k of SYNCED) {
    try {
      const raw = localStorage.getItem(k)
      if (raw == null) continue
      const v = JSON.parse(raw) as Record<string, unknown>
      // La disponibilità ("caffè fino alle 18") vale solo qui e ora.
      if (k === 'duepassiqui.prefs' && v && typeof v === 'object') delete v.available
      out[k] = v
    } catch {
      /* valore illeggibile: non si sincronizza */
    }
  }
  return out
}

function applySnapshot(s: Snapshot) {
  for (const k of SYNCED) {
    try {
      if (k in s) localStorage.setItem(k, JSON.stringify(s[k]))
    } catch {
      /* ignora */
    }
  }
}

const hashOf = (s: Snapshot) => bytesToHex(sha256(new TextEncoder().encode(JSON.stringify(s)))).slice(0, 32)

/** Il tag "d" non dice niente dell'app: è derivato dalla chiave. */
const dTag = (pk: string) => bytesToHex(sha256(new TextEncoder().encode(`duepassiqui-vault|${pk}`))).slice(0, 32)

// ---------- relay ----------

let pool: SimplePool | null = null
const getPool = () => (pool ??= new SimplePool({ enablePing: true, enableReconnect: true }))
/** relay.nos.social rifiuta il kind 30078 ("kind not allowed", verificato 2026-12): si salta. */
const NO_APP_DATA = new Set(['wss://relay.nos.social'])
const vaultRelays = () => INBOX_POOL.filter((u) => !NO_APP_DATA.has(u))

async function fetchRemote({ sk, ek }: Keys): Promise<{ ev: Event; data: Snapshot } | null> {
  const pk = getPublicKey(sk)
  const evs = await getPool().querySync(vaultRelays(), { kinds: [KIND_VAULT], authors: [pk], '#d': [dTag(pk)] }, { maxWait: QUERY_MS })
  const ev = evs.filter((e) => e.pubkey === pk).sort((a, b) => b.created_at - a.created_at)[0]
  if (!ev) return null
  if (!ev.content) return { ev, data: {} } // versione cancellata
  try {
    // Chiave simmetrica al posto della chiave di conversazione ECDH: niente curva ellittica.
    const data = JSON.parse(nip44.decrypt(ev.content, ek)) as { v?: number; d?: Snapshot }
    return { ev, data: data.d && typeof data.d === 'object' ? data.d : {} }
  } catch {
    throw new VaultFail('decrypt')
  }
}

async function publish({ sk, ek }: Keys, data: Snapshot | null, createdAt: number): Promise<number> {
  const pk = getPublicKey(sk)
  const content = data ? nip44.encrypt(JSON.stringify({ v: 2, d: data }), ek) : ''
  const ev = finalizeEvent({ kind: KIND_VAULT, created_at: createdAt, tags: [['d', dTag(pk)]], content }, sk)
  const res = await Promise.allSettled(getPool().publish(vaultRelays(), ev))
  const ok = res.filter((r) => r.status === 'fulfilled').length
  if (!ok) throw new VaultFail('offline')
  return ok
}

/** Sempre dopo l'ultima versione nota: un evento sostituibile vince solo se più recente. */
const nextStamp = (after: number) => Math.max(Math.floor(Date.now() / 1000), after + 1)

// ---------- chiave: 12 parole ----------

export const newWords = () => generateSeedWords()
const normWords = (w: string) => w.trim().toLowerCase().split(/\s+/).join(' ')

function keysFromWords(words: string): Keys {
  const w = normWords(words)
  if (!validateWords(w)) throw new VaultFail('badWords')
  // Firma: percorso NIP-06 standard. Cifratura: HKDF dal seme BIP-39 (non dalla chiave di firma).
  return { sk: privateKeyFromSeedWords(w), ek: hkdf(sha256, mnemonicToSeedSync(w), salt(), EK_INFO, 32) }
}

// ---------- chiave: passkey (WebAuthn PRF) ----------

export const passkeySupported = () => typeof window !== 'undefined' && 'PublicKeyCredential' in window && !!navigator.credentials

const rand = (n: number) => crypto.getRandomValues(new Uint8Array(n))
const b64u = (b: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
const unb64u = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))
const salt = () => new TextEncoder().encode(PRF_SALT)

function keysFromPrf(out: BufferSource): Keys {
  const bytes = out instanceof ArrayBuffer ? new Uint8Array(out) : new Uint8Array(out.buffer, out.byteOffset, out.byteLength)
  return {
    sk: hkdf(sha256, bytes, salt(), new TextEncoder().encode('duepassiqui vault key'), 32),
    ek: hkdf(sha256, bytes, salt(), EK_INFO, 32),
  }
}

function webauthnFail(e: unknown): never {
  if (e instanceof VaultFail) throw e
  const name = (e as { name?: string })?.name
  throw new VaultFail(name === 'NotAllowedError' || name === 'AbortError' ? 'cancelled' : 'noPasskey')
}

async function prfGet(cred?: string): Promise<{ keys: Keys; cred: string }> {
  try {
    const got = (await navigator.credentials.get({
      publicKey: {
        challenge: rand(32),
        rpId: location.hostname,
        userVerification: 'required',
        allowCredentials: cred ? [{ type: 'public-key', id: unb64u(cred) }] : [],
        extensions: { prf: { eval: { first: salt() } } },
      },
    })) as PublicKeyCredential | null
    if (!got) throw new VaultFail('cancelled')
    const first = got.getClientExtensionResults().prf?.results?.first
    if (!first) throw new VaultFail('noPrf')
    return { keys: keysFromPrf(first), cred: b64u(got.rawId) }
  } catch (e) {
    webauthnFail(e)
  }
}

async function prfCreate(): Promise<{ keys: Keys; cred: string }> {
  let created: PublicKeyCredential | null
  try {
    created = (await navigator.credentials.create({
      publicKey: {
        challenge: rand(32),
        rp: { name: 'DuePassiQui', id: location.hostname },
        user: { id: rand(16), name: 'DuePassiQui', displayName: 'DuePassiQui' },
        pubKeyCredParams: [
          { type: 'public-key', alg: -7 },
          { type: 'public-key', alg: -257 },
        ],
        authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
        extensions: { prf: { eval: { first: salt() } } },
      },
    })) as PublicKeyCredential | null
  } catch (e) {
    webauthnFail(e)
  }
  if (!created) throw new VaultFail('cancelled')
  const prf = created.getClientExtensionResults().prf
  const cred = b64u(created.rawId)
  if (prf?.results?.first) return { keys: keysFromPrf(prf.results.first), cred }
  if (prf?.enabled === false) throw new VaultFail('noPrf')
  // Alcuni sistemi danno il segreto solo in fase di accesso: si chiede subito.
  return prfGet(cred)
}

// ---------- operazioni ----------

async function run<T>(f: () => Promise<T>): Promise<T | null> {
  set({ busy: true, error: null })
  try {
    return await f()
  } catch (e) {
    set({ error: e instanceof VaultFail ? e.code : 'offline' })
    return null
  } finally {
    set({ busy: false })
  }
}

/** Primo salvataggio con una chiave nuova. Se la chiave ha già dati sui relay, non li sovrascrive. */
async function start(k: Keys, method: VaultMethod, extra: { words?: string; cred?: string }) {
  const remote = await fetchRemote(k)
  if (remote && remote.ev.content) {
    // Stessa passkey/parole di un profilo già salvato: si ripristina invece di sovrascrivere.
    adopt(k, method, extra, remote)
    return
  }
  const data = snapshot()
  const at = nextStamp(remote?.ev.created_at ?? 0)
  const relays = await publish(k, data, at)
  saveLocal({ ...keysHex(k), method, ...extra, lastSync: at, hash: hashOf(data), relays })
}

function adopt(k: Keys, method: VaultMethod, extra: { words?: string; cred?: string }, remote: { ev: Event; data: Snapshot }) {
  applySnapshot(remote.data)
  saveLocal({ ...keysHex(k), method, ...extra, lastSync: remote.ev.created_at, hash: hashOf(snapshot()), relays: 0 })
  location.reload()
}

/** Salva con 12 parole già mostrate all'utente. */
export const createWithWords = (words: string) =>
  run(async () => start(keysFromWords(words), 'phrase', { words: normWords(words) }))

export const createWithPasskey = () =>
  run(async () => {
    if (!passkeySupported()) throw new VaultFail('noPasskey')
    const { keys, cred } = await prfCreate()
    await start(keys, 'passkey', { cred })
  })

async function restore(k: Keys, method: VaultMethod, extra: { words?: string; cred?: string }) {
  const remote = await fetchRemote(k)
  if (!remote || !remote.ev.content) throw new VaultFail('notFound')
  adopt(k, method, extra, remote)
}

export const restoreWithWords = (words: string) =>
  run(async () => restore(keysFromWords(words), 'phrase', { words: normWords(words) }))

export const restoreWithPasskey = () =>
  run(async () => {
    if (!passkeySupported()) throw new VaultFail('noPasskey')
    const { keys, cred } = await prfGet()
    await restore(keys, 'passkey', { cred })
  })

let syncing = false
/** Salva le modifiche locali. Non sovrascrive una versione più nuova di un altro dispositivo. */
export async function syncVault(force = false, check = false) {
  const l = local
  if (!l || syncing || state.pending) return
  const data = snapshot()
  const hash = hashOf(data)
  const same = !force && hash === l.hash
  if (same && !check) return
  syncing = true
  await run(async () => {
    const k = keysOf(l)
    const remote = await fetchRemote(k)
    if (remote && remote.ev.created_at > l.lastSync && !remote.ev.content) {
      // Eliminato da un altro dispositivo: si scollega anche qui (i dati locali restano).
      saveLocal(null)
      throw new VaultFail('deleted')
    }
    if (remote && remote.ev.created_at > l.lastSync) {
      if (hashOf(remote.data) === hash) {
        saveLocal({ ...l, lastSync: remote.ev.created_at, hash })
        return
      }
      set({ pending: true })
      return
    }
    if (same) return
    const at = nextStamp(l.lastSync)
    const relays = await publish(k, data, at)
    saveLocal({ ...l, lastSync: at, hash, relays })
  })
  syncing = false
}

/** Versione più nuova da un altro dispositivo: usa quella (ricarica l'app). */
export const takeOtherVersion = () =>
  run(async () => {
    const l = local
    if (!l) return
    const k = keysOf(l)
    const remote = await fetchRemote(k)
    if (!remote || !remote.ev.content) throw new VaultFail('notFound')
    adopt(k, l.method, { words: l.words, cred: l.cred }, remote)
  })

/** Versione più nuova da un altro dispositivo: tieni questa e sovrascrivi. */
export const keepThisVersion = () =>
  run(async () => {
    const l = local
    if (!l) return
    const k = keysOf(l)
    const remote = await fetchRemote(k)
    const data = snapshot()
    const at = nextStamp(Math.max(l.lastSync, remote?.ev.created_at ?? 0))
    const relays = await publish(k, data, at)
    saveLocal({ ...l, lastSync: at, hash: hashOf(data), relays })
    set({ pending: false })
  })

/**
 * Elimina il profilo salvato: sui relay resta una versione vuota (sostituisce quella cifrata) più
 * una richiesta di cancellazione NIP-09; la chiave sparisce da questo dispositivo. I dati locali
 * (profilo, blocchi…) restano dove sono.
 */
export const deleteVault = () =>
  run(async () => {
    const l = local
    if (!l) return
    const k = keysOf(l)
    const sk = k.sk
    const pk = getPublicKey(sk)
    const at = nextStamp(l.lastSync)
    await publish(k, null, at)
    const del = finalizeEvent(
      { kind: 5, created_at: at, tags: [['a', `${KIND_VAULT}:${pk}:${dTag(pk)}`], ['k', String(KIND_VAULT)]], content: '' },
      sk,
    )
    await Promise.allSettled(getPool().publish(vaultRelays(), del))
    saveLocal(null)
    set({ pending: false })
  })

/** Dimentica solo su questo dispositivo (senza toccare i relay). */
export function forgetVaultHere() {
  saveLocal(null)
  set({ pending: false, error: null })
}

export const clearVaultError = () => set({ error: null })

let started = false
/** Salvataggio automatico: ogni 20 s se qualcosa è cambiato, e quando l'app va in background. */
export function startVaultSync() {
  if (started) return
  started = true
  setInterval(() => void syncVault(), SYNC_EVERY_MS)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') void syncVault()
  })
  // All'avvio si guarda anche se un altro dispositivo ha salvato qualcosa di più nuovo.
  void syncVault(false, true)
}
