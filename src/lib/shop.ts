import { useSyncExternalStore } from 'react'
import { DEFAULT_RADIUS_KM, MAX_DESCRIPTION } from './config'
import { isBizKind, type BizInfo } from './biz'
import { cleanNick, isRadius, isValidNick, type Radius } from './protocol'
import { validTicket } from './ticket'

/**
 * Modalità attività: questo dispositivo (di solito il tablet al bancone) fa da "bot" di
 * un'attività, senza server. Ha un'identità sua, stabile (il link del QR non cambia) e separata
 * da quella personale: mentre il negozio è aperto, il dispositivo non è anche una persona in zona.
 *
 * Tutto resta in questo browser: chiave, biglietto d'ingresso, scheda dell'attività, posizione
 * fissa del negozio. La chiave è l'identità dell'attività: chi la copia può fingersi lei.
 */

export type ShopConfig = {
  info: BizInfo
  /** Posizione del negozio, fissata una volta: l'annuncio non segue il dispositivo. */
  place: { lat: number; lon: number } | null
  radius: Radius
  /** Primo messaggio a ogni cliente, con le risposte rapide. */
  greeting: string
  quick: string[]
}

type Stored = { sk?: string; ticket?: string; cfg: ShopConfig; open?: boolean }

const KEY = 'duepassiqui.shop'
const MAX_GREETING = 500

export const EMPTY_SHOP: ShopConfig = {
  info: { name: '', description: '', kind: 'bar' },
  place: null,
  radius: DEFAULT_RADIUS_KM,
  greeting: '',
  quick: [],
}

let cache: Stored | null = load()
const subs = new Set<() => void>()

function load(): Stored | null {
  try {
    const x = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Stored | null
    if (!x || typeof x !== 'object' || !x.cfg) return null
    if (x.sk && !/^[0-9a-f]{64}$/.test(x.sk)) delete x.sk
    return { ...x, cfg: { ...EMPTY_SHOP, ...x.cfg, info: { ...EMPTY_SHOP.info, ...x.cfg.info } } }
  } catch {
    return null
  }
}

function save(next: Stored | null) {
  cache = next
  try {
    if (next) localStorage.setItem(KEY, JSON.stringify(next))
    else localStorage.removeItem(KEY)
  } catch {
    /* spazio pieno o modalità privata */
  }
  for (const f of subs) f()
}

export const shopConfig = (): ShopConfig => cache?.cfg ?? EMPTY_SHOP

export function useShopConfig(): ShopConfig {
  return useSyncExternalStore(
    (f) => {
      subs.add(f)
      return () => subs.delete(f)
    },
    shopConfig,
  )
}

export function saveShopConfig(cfg: ShopConfig) {
  save({ ...(cache ?? {}), cfg: cleanShopConfig(cfg) })
}

/** Ripulita e limitata come fa l'app con gli annunci ricevuti. */
export function cleanShopConfig(c: ShopConfig): ShopConfig {
  const line = (x: string | undefined, max: number) => (x ?? '').replace(/\s+/g, ' ').trim().slice(0, max)
  const tags = (c.info.tags ?? []).map((x) => line(x, 24)).filter(Boolean).slice(0, 5)
  const address = line(c.info.address, 80)
  const hours = line(c.info.hours, 80)
  return {
    info: {
      name: cleanNick(c.info.name),
      description: c.info.description.trim().slice(0, MAX_DESCRIPTION),
      kind: isBizKind(c.info.kind) ? c.info.kind : 'other',
      ...(address ? { address } : {}),
      ...(hours ? { hours } : {}),
      ...(tags.length ? { tags } : {}),
    },
    place:
      c.place && Math.abs(c.place.lat) <= 90 && Math.abs(c.place.lon) <= 180
        ? { lat: c.place.lat, lon: c.place.lon }
        : null,
    radius: isRadius(c.radius) ? c.radius : DEFAULT_RADIUS_KM,
    greeting: c.greeting.trim().slice(0, MAX_GREETING),
    quick: [...new Set(c.quick.map((q) => line(q, 40)).filter(Boolean))].slice(0, 6),
  }
}

/** Cosa manca per aprire: null se è tutto a posto. */
export function shopMissing(c: ShopConfig): 'name' | 'description' | 'place' | null {
  if (!isValidNick(c.info.name)) return 'name'
  if (!c.info.description.trim()) return 'description'
  if (!c.place) return 'place'
  return null
}

/** Chiave dell'attività (hex), se già creata. */
export const shopKey = (): string | null => cache?.sk ?? null

export function saveShopKey(sk: string) {
  save({ ...(cache ?? { cfg: EMPTY_SHOP }), sk, ticket: undefined })
}

/** Biglietto d'ingresso già calcolato per questa chiave. */
export function shopTicket(pk: string): string | undefined {
  const t = cache?.ticket
  return t && validTicket(pk, t) ? t : undefined
}

export function saveShopTicket(ticket: string) {
  if (cache) save({ ...cache, ticket })
}

/** Il negozio era aperto quando il browser si è chiuso: alla riapertura si riapre da solo. */
export const shopWasOpen = () => !!cache?.open && !!cache.sk

export function setShopOpen(open: boolean) {
  if (cache && !!cache.open !== open) save({ ...cache, open })
}
