import { getPow } from 'nostr-tools/nip13'
import type { NostrEvent } from 'nostr-tools/pure'
import { APP_TAG, BIZ_POW, DEFAULT_RADIUS_KM, GEOHASH_PRECISION, KIND_BIZ, MAX_DESCRIPTION, PRESENCE_MAX_AGE_S } from './config'
import { cleanInbox, cleanNick, isRadius, isValidNick, type Radius } from './protocol'
import { validTicket } from './ticket'

/**
 * Attività commerciali in zona (bar, ristoranti, negozi, servizi…), gestite da un bot fatto con
 * l'SDK (cartella `sdk/`). Si annunciano come le persone, ma con un kind proprio e sempre
 * riconoscibili come attività; il bot risponde alle chat ma non può iniziarle.
 */

export const BIZ_KINDS = ['bar', 'food', 'shop', 'beauty', 'health', 'sport', 'culture', 'lodging', 'service', 'other'] as const
export type BizKind = (typeof BIZ_KINDS)[number]
export const isBizKind = (x: unknown): x is BizKind => (BIZ_KINDS as readonly unknown[]).includes(x)

const MAX_BIZ_INFO = 80

/** Annuncio di un'attività, come lo riceve l'app. */
export type Biz = {
  pubkey: string
  name: string
  description: string
  kind: BizKind
  /** Indirizzo e orari, scritti dall'attività (testo libero, corto). */
  address?: string
  hours?: string
  tags: string[]
  cell: string
  radius: Radius
  inbox: string[]
  at: number
}

const short = (x: unknown) =>
  typeof x === 'string'
    ? x.normalize('NFC').replace(/[\p{C}\u200B-\u200F\u2028-\u202F\u2060-\u206F]/gu, '').replace(/\s+/g, ' ').trim().slice(0, MAX_BIZ_INFO) || undefined
    : undefined

export type BizInfo = { name: string; description: string; kind: BizKind; address?: string; hours?: string; tags?: string[] }

/** Contenuto dell'annuncio (lo pubblica il bot). `tk`: biglietto d'ingresso della chiave. */
export function bizContent(b: BizInfo, radius: Radius, inbox: string[], tk: string): string {
  return JSON.stringify({
    app: APP_TAG, n: b.name, d: b.description, k: b.kind, t: b.tags ?? [], r: radius, ib: inbox, tk,
    ...(b.address ? { a: b.address } : {}), ...(b.hours ? { h: b.hours } : {}),
  })
}

/** Uscita: l'attività chiude (il bot si ferma) e sparisce subito dagli elenchi. */
export function bizLeaveContent(): string {
  return JSON.stringify({ app: APP_TAG, gone: 1 })
}

/** Tag dell'annuncio: zona a 1, 5 e 20-40 km, come le persone. */
export function bizTags(cell: string, nowSec: number, ttlSec: number): string[][] {
  return [['g', cell], ['g', cell.slice(0, 5)], ['g', cell.slice(0, 4)], ['t', APP_TAG], ['expiration', String(nowSec + ttlSec)]]
}

/** Valida un annuncio di attività ricevuto. Null se non valido, vecchio o senza abbastanza lavoro. */
export function parseBiz(ev: NostrEvent, nowSec: number): Biz | { pubkey: string; gone: true; at: number } | null {
  if (ev.kind !== KIND_BIZ || getPow(ev.id) < BIZ_POW) return null
  if (nowSec - ev.created_at > PRESENCE_MAX_AGE_S || ev.created_at - nowSec > 30) return null
  if (!ev.tags.some((t) => t[0] === 't' && t[1] === APP_TAG)) return null
  const cell = ev.tags.find((t) => t[0] === 'g' && t[1]?.length === GEOHASH_PRECISION)?.[1]
  if (!cell || !/^[0-9b-hjkmnp-z]+$/.test(cell)) return null
  try {
    const c = JSON.parse(ev.content)
    if (c?.app === APP_TAG && c.gone === 1) return { pubkey: ev.pubkey, gone: true, at: ev.created_at * 1000 }
    if (c?.app !== APP_TAG || typeof c.n !== 'string' || typeof c.d !== 'string' || !isBizKind(c.k)) return null
    if (!validTicket(ev.pubkey, c.tk)) return null
    const name = cleanNick(c.n)
    const description = c.d.trim().slice(0, MAX_DESCRIPTION)
    if (!isValidNick(name) || !description) return null
    const tags = Array.isArray(c.t) ? c.t.filter((x: unknown): x is string => typeof x === 'string').map((x: string) => x.trim().slice(0, 24)).filter(Boolean).slice(0, 5) : []
    return {
      pubkey: ev.pubkey, name, description, kind: c.k, tags, cell,
      radius: isRadius(c.r) ? c.r : DEFAULT_RADIUS_KM,
      inbox: cleanInbox(c.ib),
      at: ev.created_at * 1000,
      ...(short(c.a) ? { address: short(c.a) } : {}),
      ...(short(c.h) ? { hours: short(c.h) } : {}),
    }
  } catch {
    return null
  }
}

// ---------- Listino (menu, catalogo, servizi) ----------

export type CatalogItem = { n: string; p?: string; d?: string }
export type CatalogSection = { n: string; items: CatalogItem[] }
export type Catalog = { title: string; sections: CatalogSection[]; note?: string }

const MAX_SECTIONS = 12
const MAX_ITEMS = 120
const str = (x: unknown, max: number) => (typeof x === 'string' ? x.replace(/[\p{Cc}]/gu, ' ').trim().slice(0, max) : '')

/** Listino ricevuto in un messaggio: ripulito e limitato. Null se vuoto o non valido. */
export function cleanCatalog(x: unknown): Catalog | null {
  const c = x as Catalog | null
  if (!c || typeof c !== 'object' || !Array.isArray(c.sections)) return null
  let count = 0
  const sections: CatalogSection[] = []
  for (const s of c.sections.slice(0, MAX_SECTIONS)) {
    if (!s || !Array.isArray(s.items)) continue
    const items: CatalogItem[] = []
    for (const it of s.items) {
      if (count >= MAX_ITEMS) break
      const n = str(it?.n, 60)
      if (!n) continue
      const p = str(it?.p, 16)
      const d = str(it?.d, 140)
      items.push({ n, ...(p ? { p } : {}), ...(d ? { d } : {}) })
      count++
    }
    if (items.length) sections.push({ n: str(s.n, 40), items })
  }
  if (!sections.length) return null
  const note = str(c.note, 200)
  return { title: str(c.title, 60) || '—', sections, ...(note ? { note } : {}) }
}

/** Risposte rapide: pulsanti sotto il messaggio di un'attività. */
export function cleanQuick(x: unknown): string[] | undefined {
  if (!Array.isArray(x)) return undefined
  const out = [...new Set(x.map((q) => str(q, 40)).filter(Boolean))].slice(0, 6)
  return out.length ? out : undefined
}
