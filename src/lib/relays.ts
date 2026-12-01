import type { SimplePool } from 'nostr-tools/pool'
import { finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools/pure'
import * as nip17 from 'nostr-tools/nip17'
import { APP_TAG, KIND_PROBE, PROBE_TIMEOUT_MS } from './config'

/**
 * Rendezvous hashing (HRW): ordina i relay per hash(chiave|url).
 * Chiunque usi la stessa chiave (area geografica o pubkey) ottiene lo stesso ordine,
 * senza bisogno di coordinarsi né di un server che assegni i relay.
 */
export async function rankRelays(key: string, pool: string[]): Promise<string[]> {
  const scored = await Promise.all(
    pool.map(async (url) => {
      const h = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${key}|${url}`)))
      const score = new DataView(h.buffer).getBigUint64(0)
      return { url, score }
    }),
  )
  return scored.sort((a, b) => (a.score < b.score ? 1 : a.score > b.score ? -1 : 0)).map((s) => s.url)
}

/**
 * I primi `k` relay funzionanti nell'ordine HRW. Se un relay è giù per tutti, tutti lo saltano
 * allo stesso modo e passano al successivo: la scelta resta coerente tra i client.
 */
export async function pickRelays(key: string, pool: string[], healthy: Set<string>, k: number): Promise<string[]> {
  const ranked = await rankRelays(key, pool)
  const ok = ranked.filter((u) => healthy.has(u))
  return ok.slice(0, k)
}

const wait = <T>(ms: number, v: T) => new Promise<T>((r) => setTimeout(() => r(v), ms))

/** Il relay inoltra eventi effimeri? Pubblica un evento di prova e attende di riceverlo indietro. */
async function probeEphemeral(pool: SimplePool, url: string): Promise<boolean> {
  const sk = generateSecretKey()
  const pk = getPublicKey(sk)
  const now = Math.floor(Date.now() / 1000)
  let sub: { close: () => void } | undefined
  const echo = new Promise<boolean>((res) => {
    sub = pool.subscribe([url], { kinds: [KIND_PROBE], authors: [pk], since: now - 5 }, {
      onevent: () => res(true),
      oneose: () => {
        const ev = finalizeEvent({ kind: KIND_PROBE, created_at: now, tags: [['t', APP_TAG]], content: '' }, sk)
        pool.publish([url], ev).forEach((p) => p.catch(() => res(false)))
      },
    })
  })
  const ok = await Promise.race([echo, wait(PROBE_TIMEOUT_MS, false)])
  sub?.close()
  return ok
}

/**
 * Il relay conserva e restituisce i gift wrap? Invia un messaggio cifrato a una chiave usa-e-getta
 * e lo rilegge. È la stessa operazione che servirà per ricevere le chat.
 */
async function probeInbox(pool: SimplePool, url: string): Promise<boolean> {
  const sk = generateSecretKey()
  const pk = getPublicKey(sk)
  const wrap = nip17.wrapEvent(sk, { publicKey: pk }, '')
  const published = await Promise.race([
    pool.publish([url], wrap)[0].then(() => true, () => false),
    wait(PROBE_TIMEOUT_MS, false),
  ])
  if (!published) return false
  let sub: { close: () => void } | undefined
  const found = new Promise<boolean>((res) => {
    sub = pool.subscribe([url], { ids: [wrap.id] }, { onevent: () => res(true), oneose: () => res(false) })
  })
  const ok = await Promise.race([found, wait(PROBE_TIMEOUT_MS, false)])
  sub?.close()
  return ok
}

/** Verifica in parallelo i due gruppi di relay. Ritorna l'insieme di quelli funzionanti. */
export async function probeRelays(
  pool: SimplePool,
  presence: string[],
  inbox: string[],
): Promise<Set<string>> {
  const checks = [
    ...presence.map(async (u) => ((await probeEphemeral(pool, u)) ? u : null)),
    ...inbox.map(async (u) => ((await probeInbox(pool, u)) ? u : null)),
  ]
  const res = await Promise.all(checks)
  return new Set(res.filter((u): u is string => !!u))
}
