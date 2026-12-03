import { useSyncExternalStore } from 'react'
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js'
import type { Profile } from './protocol'

/**
 * Fiducia senza impronte digitali e senza server.
 *
 * - Identità con reputazione (facoltativa): la chiave resta su questo dispositivo anche dopo
 *   "Disattiva", così le persone incontrate di persona possono attestarlo e l'attestato vale anche
 *   nelle sessioni successive. Chi la attiva rinuncia a una parte dell'anonimato: chi lo ha già
 *   incontrato lo riconosce. Si può cancellare in ogni momento (riparte da zero).
 * - Memoria dei blocchi: il dispositivo ricorda chi hai bloccato (chiave e profilo) anche dopo
 *   "Disattiva". Non esce mai dal telefono. Serve a nascondere di nuovo un'identità con
 *   reputazione bloccata e ad avvisarti se ricompare un profilo molto simile.
 * - Filtri: mostrare o accettare richieste solo da chi ha attestati di incontro.
 */

const ID_KEY = 'duepassiqui.identity'
const BLOCK_KEY = 'duepassiqui.blockmem'
const TRUST_KEY = 'duepassiqui.trust'

export type LongIdentity = { sk: string; created: number; ticket?: string; met: string[] }
export type MinVouches = 0 | 1 | 3
export type TrustPrefs = { long: boolean; minVouches: MinVouches; verifiedRequests: boolean }
export type BlockMem = { pk: string; nick: string; desc: string; tags: string[]; at: number }

const BLOCK_TTL_MS = 180 * 24 * 3600_000
const BLOCK_MAX = 200

function read<T>(key: string, fallback: T): T {
  try {
    const v = localStorage.getItem(key)
    return v ? (JSON.parse(v) as T) : fallback
  } catch {
    return fallback
  }
}
function write(key: string, v: unknown) {
  try {
    if (v === null) localStorage.removeItem(key)
    else localStorage.setItem(key, JSON.stringify(v))
  } catch {
    /* ignora */
  }
}

function loadTrust(): TrustPrefs {
  const p = read<Partial<TrustPrefs>>(TRUST_KEY, {})
  const mv = p.minVouches === 1 || p.minVouches === 3 ? p.minVouches : 0
  return { long: p.long === true, minVouches: mv, verifiedRequests: p.verifiedRequests === true }
}

function loadIdentity(): LongIdentity | null {
  const x = read<Partial<LongIdentity> | null>(ID_KEY, null)
  if (!x || typeof x.sk !== 'string' || !/^[0-9a-f]{64}$/.test(x.sk)) return null
  return {
    sk: x.sk,
    created: typeof x.created === 'number' ? x.created : Date.now(),
    ticket: typeof x.ticket === 'string' ? x.ticket : undefined,
    met: Array.isArray(x.met) ? x.met.filter((m) => typeof m === 'string' && /^[0-9a-f]{64}$/.test(m)) : [],
  }
}

function loadBlocks(): BlockMem[] {
  const now = Date.now()
  return read<BlockMem[]>(BLOCK_KEY, []).filter((b) => b && typeof b.pk === 'string' && now - b.at < BLOCK_TTL_MS)
}

type Snap = { trust: TrustPrefs; identity: LongIdentity | null; blocks: BlockMem[] }
let snap: Snap = { trust: loadTrust(), identity: loadIdentity(), blocks: loadBlocks() }
const listeners = new Set<() => void>()
const set = (patch: Partial<Snap>) => {
  snap = { ...snap, ...patch }
  listeners.forEach((f) => f())
}

export function useTrust(): Snap {
  return useSyncExternalStore(
    (f) => (listeners.add(f), () => listeners.delete(f)),
    () => snap,
  )
}
export const trust = () => snap.trust
export const longIdentity = () => snap.identity

export function setTrust(patch: Partial<TrustPrefs>) {
  const t = { ...snap.trust, ...patch }
  write(TRUST_KEY, t)
  set({ trust: t })
}

/** Chiave dell'identità con reputazione; la crea se manca. Null se l'opzione è spenta. */
export function longKey(fresh: () => Uint8Array): { sk: Uint8Array; ticket?: string } | null {
  if (!snap.trust.long) return null
  let id = snap.identity
  if (!id) {
    id = { sk: bytesToHex(fresh()), created: Date.now(), met: [] }
    write(ID_KEY, id)
    set({ identity: id })
  }
  return { sk: hexToBytes(id.sk), ticket: id.ticket }
}

export function saveTicket(ticket: string) {
  if (!snap.identity) return
  const id = { ...snap.identity, ticket }
  write(ID_KEY, id)
  set({ identity: id })
}

/** Persone incontrate di persona con questa identità (per riconoscere gli attestati "di conoscenti"). */
export function rememberMet(pk: string) {
  if (!snap.identity || snap.identity.met.includes(pk)) return
  const id = { ...snap.identity, met: [...snap.identity.met, pk].slice(-500) }
  write(ID_KEY, id)
  set({ identity: id })
}

export function resetIdentity() {
  write(ID_KEY, null)
  set({ identity: null })
}

// ---------- Memoria dei blocchi ----------

export function rememberBlock(pk: string, p?: Profile) {
  const rest = snap.blocks.filter((b) => b.pk !== pk)
  const b: BlockMem = { pk, nick: p?.nick ?? '', desc: p?.description ?? '', tags: p?.tags ?? [], at: Date.now() }
  const blocks = [...rest, b].slice(-BLOCK_MAX)
  write(BLOCK_KEY, blocks)
  set({ blocks })
}

export function forgetBlocks() {
  write(BLOCK_KEY, null)
  set({ blocks: [] })
}

export const blockedForever = (pk: string) => snap.blocks.some((b) => b.pk === pk)

const normNick = (n: string) =>
  n
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/-[a-z0-9]{5}$/, '') // suffisso automatico anti-omonimia
    .replace(/[^a-z]/g, '')

function lev(a: string, b: string): number {
  if (Math.abs(a.length - b.length) > 2) return 3
  const d = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    let prev = d[0]
    d[0] = i
    for (let j = 1; j <= b.length; j++) {
      const tmp = d[j]
      d[j] = Math.min(d[j] + 1, d[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1))
      prev = tmp
    }
  }
  return d[b.length]
}

const words = (s: string) => new Set(s.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').split(/[^a-z0-9]+/).filter((w) => w.length >= 3))

/**
 * Profilo molto simile a uno bloccato in passato (stesso nickname a meno di 1-2 lettere, oppure
 * descrizione quasi uguale). Solo un avviso: profili simili possono essere di persone diverse.
 */
export function similarToBlocked(pk: string, p: Profile): boolean {
  const n = normNick(p.nick)
  const w = words(p.description)
  for (const b of snap.blocks) {
    if (b.pk === pk) return true
    const bn = normNick(b.nick)
    if (n.length >= 3 && bn.length >= 3 && lev(n, bn) <= (n.length >= 6 ? 2 : 1)) return true
    const bw = words(b.desc)
    if (w.size >= 3 && bw.size >= 3) {
      let shared = 0
      for (const x of w) if (bw.has(x)) shared++
      if (shared >= 3 && shared / new Set([...w, ...bw]).size >= 0.6) return true
    }
  }
  return false
}
