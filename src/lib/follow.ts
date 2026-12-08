import { useSyncExternalStore } from 'react'
import type { BizKind } from './biz'

/**
 * Attività seguite: solo su questo dispositivo, nessuno lo sa. Quando una di queste è in zona
 * con un'offerta lampo nuova, arriva un avviso. `o`: ultima offerta già notificata.
 */
export type Followed = { n: string; k: BizKind; at: number; o?: string }

const KEY = 'duepassiqui.follow'
const MAX = 100

let cache: Record<string, Followed> = load()
const subs = new Set<() => void>()

function load(): Record<string, Followed> {
  try {
    const x = JSON.parse(localStorage.getItem(KEY) ?? '{}')
    return x && typeof x === 'object' && !Array.isArray(x) ? x : {}
  } catch {
    return {}
  }
}

function save(next: Record<string, Followed>) {
  cache = next
  try {
    localStorage.setItem(KEY, JSON.stringify(next))
  } catch {
    /* spazio pieno o modalità privata */
  }
  for (const f of subs) f()
}

export const offerKey = (o: { text: string; until: number }) => `${o.until}:${o.text}`

export function getFollowed(): Record<string, Followed> {
  return cache
}

export const isFollowed = (pk: string) => !!cache[pk]

/** Segui (con l'offerta in corso già "vista", per non notificarla subito) o smetti di seguire. */
export function setFollow(pk: string, on: { n: string; k: BizKind; offer?: { text: string; until: number } } | null) {
  const next = { ...cache }
  if (!on) delete next[pk]
  else {
    next[pk] = { n: on.n, k: on.k, at: Date.now(), ...(on.offer ? { o: offerKey(on.offer) } : {}) }
    const extra = Object.keys(next).length - MAX
    if (extra > 0) for (const [k] of Object.entries(next).sort((a, b) => a[1].at - b[1].at).slice(0, extra)) delete next[k]
  }
  save(next)
}

/** Segna l'offerta come già notificata. Vero se era nuova. */
export function markOfferSeen(pk: string, o: { text: string; until: number }): boolean {
  const f = cache[pk]
  const k = offerKey(o)
  if (!f || f.o === k) return false
  save({ ...cache, [pk]: { ...f, o: k } })
  return true
}

export function useFollowed(): Record<string, Followed> {
  return useSyncExternalStore(
    (f) => {
      subs.add(f)
      return () => subs.delete(f)
    },
    () => cache,
  )
}
