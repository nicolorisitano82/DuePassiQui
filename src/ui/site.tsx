import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { getConsent, onConsent, startConsent } from '../lib/consent'
import { useI18n } from '../i18n'
import { session } from '../lib/session'
import { DEFAULT_CONFIG, loadSiteConfig, type AdSize, type SiteConfig } from '../lib/siteConfig'

// ---------- Stato del sito: configurazione e consenso ----------

type SiteState = { config: SiteConfig; loaded: boolean; consent: boolean }
let siteState: SiteState = { config: DEFAULT_CONFIG, loaded: false, consent: false }
const listeners = new Set<() => void>()
const setSite = (p: Partial<SiteState>) => {
  siteState = { ...siteState, ...p }
  listeners.forEach((f) => f())
}

/** Da chiamare una volta all'avvio: legge config.json e, se attivo, avvia Iubenda. */
export function initSite() {
  void loadSiteConfig().then((config) => {
    setSite({ config, loaded: true })
    session.setStunServers(config.calls.stunServers)
    onConsent((c) => setSite({ consent: c.ads }))
    startConsent(config.iubenda)
    setSite({ consent: getConsent().ads })
  })
}

export function useSite() {
  return useSyncExternalStore(
    (f) => (listeners.add(f), () => listeners.delete(f)),
    () => siteState,
  )
}

// ---------- Banner ----------

const dims = (s: AdSize) => {
  const [w, h] = s.split('X').map(Number)
  return { w, h }
}

/**
 * Spazio pubblicitario. Il banner gira in `ad.html` dentro un iframe sandbox senza
 * allow-same-origin: lo script pubblicitario non può leggere né modificare l'app.
 * Compare solo se `banner.enabled` è true in config.json e, con Iubenda attivo, dopo la
 * scelta sul consenso. Formato: desktopSize se c'è spazio, altrimenti mobileSize.
 * `onlyWide`: solo il formato largo (la striscia in cima), niente se non ci sta.
 */
export function AdBanner({ className = '', onlyWide = false }: { className?: string; onlyWide?: boolean }) {
  const { config, consent } = useSite()
  const { t } = useI18n()
  const ref = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)

  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const ro = new ResizeObserver(([e]) => setWidth(Math.round(e.contentRect.width)))
    ro.observe(el)
    setWidth(el.clientWidth)
    return () => ro.disconnect()
  }, [])

  const desktop = dims(config.banner.desktopSize)
  const on = config.banner.enabled && consent && !(onlyWide && width > 0 && width < desktop.w)
  const size = width >= desktop.w ? config.banner.desktopSize : config.banner.mobileSize
  const { w, h } = dims(size)

  return (
    <div ref={ref} className={`ad-wrap ${className}`} hidden={!on}>
      {on && width > 0 && (
        <div className="ad-slot" style={{ width: Math.min(w, width), height: h }}>
          <iframe
            key={size}
            src={`./ad.html?size=${size}`}
            title={t.common.ad}
            width={w}
            height={h}
            scrolling="no"
            loading="lazy"
            referrerPolicy="origin"
            sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox"
          />
          <span className="ad-label">{t.common.ad}</span>
        </div>
      )}
    </div>
  )
}

/**
 * Barra inferiore fissa (banner + tab) sul telefono. Ne pubblica l'altezza in --dock-h,
 * così il contenuto non finisce sotto la barra.
 */
export function BottomDock({ children }: { children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const root = document.documentElement
    const ro = new ResizeObserver(() => root.style.setProperty('--dock-h', `${el.offsetHeight}px`))
    ro.observe(el)
    return () => {
      ro.disconnect()
      root.style.removeProperty('--dock-h')
    }
  }, [])
  return (
    <div ref={ref} className="bottom-dock">
      {children}
    </div>
  )
}
