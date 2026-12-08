/**
 * Configurazione del sito letta a runtime da `config.json` (accanto a index.html).
 * Si modifica direttamente sul server, senza ricompilare: es. "banner.enabled": false.
 * Se il file manca o non è valido, valgono i default (banner e Iubenda spenti).
 */

// 320X50 non c'è più: Altervista per quel formato non serve annunci (resta vuoto).
export type AdSize = '728X90' | '300X250'
const AD_SIZES: AdSize[] = ['728X90', '300X250']

export type SiteConfig = {
  banner: { enabled: boolean; desktopSize: AdSize; mobileSize: AdSize }
  /** widgetId: l'ID nello script embed di Iubenda (embeds.iubenda.com/widgets/<widgetId>.js). */
  iubenda: { enabled: boolean; widgetId: string; cookiePolicyId: number }
  /** GIF da GIPHY: chiave API gratuita (developers.giphy.com). Senza chiave la funzione è spenta. */
  gifs: { enabled: boolean; apiKey: string; rating: GifRating }
  /** Chiamate dirette; stunServers vuoto = lista pubblica predefinita (usata solo se si sceglie STUN). */
  calls: { enabled: boolean; stunServers: string[] }
}

export type GifRating = 'g' | 'pg' | 'pg-13' | 'r'
const RATINGS: GifRating[] = ['g', 'pg', 'pg-13', 'r']

export const DEFAULT_CONFIG: SiteConfig = {
  banner: { enabled: false, desktopSize: '728X90', mobileSize: '300X250' },
  iubenda: { enabled: false, widgetId: '', cookiePolicyId: 0 },
  gifs: { enabled: false, apiKey: '', rating: 'pg' },
  calls: { enabled: true, stunServers: [] },
}

const size = (x: unknown, d: AdSize): AdSize =>
  typeof x === 'string' && AD_SIZES.includes(x.toUpperCase() as AdSize) ? (x.toUpperCase() as AdSize) : d
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const posInt = (x: unknown) => (typeof x === 'number' && Number.isInteger(x) && x > 0 ? x : 0)

function parse(raw: unknown): SiteConfig {
  const c = (raw ?? {}) as Record<string, Record<string, unknown> | undefined>
  const b = c.banner ?? {}
  const i = c.iubenda ?? {}
  const g = c.gifs ?? {}
  const k = c.calls ?? {}
  const stunServers = Array.isArray(k.stunServers)
    ? k.stunServers.filter((u): u is string => typeof u === 'string' && /^stuns?:[a-z0-9.-]+(:\d{1,5})?$/i.test(u)).slice(0, 10)
    : []
  const apiKey = typeof g.apiKey === 'string' && /^[A-Za-z0-9]{16,64}$/.test(g.apiKey) ? g.apiKey : ''
  const rating = RATINGS.includes(g.rating as GifRating) ? (g.rating as GifRating) : 'pg'
  // Solo un UUID: l'URL dello script lo costruisce l'app, il file di configurazione non può indicarne altri.
  const widgetId = typeof i.widgetId === 'string' && UUID.test(i.widgetId) ? i.widgetId.toLowerCase() : ''
  return {
    banner: {
      enabled: b.enabled === true,
      desktopSize: size(b.desktopSize, DEFAULT_CONFIG.banner.desktopSize),
      mobileSize: size(b.mobileSize, DEFAULT_CONFIG.banner.mobileSize),
    },
    iubenda: {
      // Senza un widgetId valido Iubenda resta spento anche se "enabled" è true.
      enabled: i.enabled === true && widgetId !== '',
      widgetId,
      // Facoltativo: serve solo per i link a privacy e cookie policy.
      cookiePolicyId: posInt(i.cookiePolicyId),
    },
    gifs: { enabled: g.enabled === true && apiKey !== '', apiKey, rating },
    calls: { enabled: k.enabled !== false, stunServers },
  }
}

let loading: Promise<SiteConfig> | null = null

/** Letta una sola volta per caricamento della pagina, sempre fresca dal server. */
export function loadSiteConfig(): Promise<SiteConfig> {
  loading ??= fetch('./config.json', { cache: 'no-store', credentials: 'omit' })
    .then((r) => (r.ok ? r.json() : null))
    .then(parse)
    .catch(() => DEFAULT_CONFIG)
  return loading
}
