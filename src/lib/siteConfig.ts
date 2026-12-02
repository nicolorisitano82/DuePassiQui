/**
 * Configurazione del sito letta a runtime da `config.json` (accanto a index.html).
 * Si modifica direttamente sul server, senza ricompilare: es. "banner.enabled": false.
 * Se il file manca o non è valido, valgono i default (banner e Iubenda spenti).
 */

export type AdSize = '728X90' | '320X50' | '300X250'
const AD_SIZES: AdSize[] = ['728X90', '320X50', '300X250']

export type SiteConfig = {
  banner: { enabled: boolean; desktopSize: AdSize; mobileSize: AdSize }
  /** widgetId: l'ID nello script embed di Iubenda (embeds.iubenda.com/widgets/<widgetId>.js). */
  iubenda: { enabled: boolean; widgetId: string; cookiePolicyId: number }
}

export const DEFAULT_CONFIG: SiteConfig = {
  banner: { enabled: false, desktopSize: '728X90', mobileSize: '320X50' },
  iubenda: { enabled: false, widgetId: '', cookiePolicyId: 0 },
}

const size = (x: unknown, d: AdSize): AdSize =>
  typeof x === 'string' && AD_SIZES.includes(x.toUpperCase() as AdSize) ? (x.toUpperCase() as AdSize) : d
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const posInt = (x: unknown) => (typeof x === 'number' && Number.isInteger(x) && x > 0 ? x : 0)

function parse(raw: unknown): SiteConfig {
  const c = (raw ?? {}) as Record<string, Record<string, unknown> | undefined>
  const b = c.banner ?? {}
  const i = c.iubenda ?? {}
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
