import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { orbs } from '../three/orbs'
import { RADIUS_OPTIONS } from '../lib/config'
import type { Radius } from '../lib/protocol'
import { session, type Conv, type Msg } from '../lib/session'
import { browserLang, setLangPref, tr, useI18n, type LangPref } from '../i18n'

export function useSession() {
  return useSyncExternalStore(session.subscribe, session.getState)
}

/** Forza un re-render periodico (per tempi relativi e scadenze). */
export function useTick(ms: number) {
  const [, setN] = useState(0)
  useEffect(() => {
    const id = setInterval(() => setN((n) => n + 1), ms)
    return () => clearInterval(id)
  }, [ms])
}

/**
 * Avatar senza volti né foto: una sfera "liquida" animata (three.js), unica per ogni chiave.
 * Sotto c'è un cerchio sfumato negli stessi colori: è la base, e il ripiego senza WebGL.
 */
export function Badge({ pubkey, size = 46 }: { pubkey: string; size?: number }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const hue = parseInt(pubkey.slice(0, 6), 16) % 360
  const hue2 = (hue + 50) % 360
  const dpr = Math.min(2, typeof devicePixelRatio === 'number' ? devicePixelRatio : 1)

  useEffect(() => {
    const c = ref.current
    if (!c) return
    return orbs.register(c, pubkey)
  }, [pubkey])

  return (
    <div
      className="badge"
      aria-hidden
      style={{
        width: size,
        height: size,
        background: `radial-gradient(circle at 35% 30%, hsl(${hue} 70% 72% / .55), hsl(${hue2} 55% 30% / .9) 75%)`,
      }}
    >
      <canvas ref={ref} width={Math.round(size * dpr)} height={Math.round(size * dpr)} />
    </div>
  )
}

/** Schermo largo (tablet orizzontale, desktop): lista e chat affiancate. */
const WIDE_QUERY = '(min-width: 900px)'
export function useWide() {
  return useSyncExternalStore(
    (fn) => {
      const mq = window.matchMedia(WIDE_QUERY)
      mq.addEventListener('change', fn)
      return () => mq.removeEventListener('change', fn)
    },
    () => window.matchMedia(WIDE_QUERY).matches,
  )
}

/** Anteprima di un messaggio per liste e avvisi. */
export function msgPreview(m: Msg | undefined): string {
  if (!m) return ''
  if (m.kind === 'text') return m.text
  const c = tr().common
  if (m.kind === 'loc') return c.location
  const what = m.gif ? 'GIF' : m.media === 'video' ? c.video : c.photo
  return m.ttl ? c.timed(what) : what
}

/** Ultimo messaggio "vero" (non di sistema) di una conversazione. */
export function lastMessage(c: Conv): Msg | undefined {
  for (let i = c.messages.length - 1; i >= 0; i--) if (c.messages[i].from !== 'system') return c.messages[i]
  return c.messages.at(-1)
}

/** Messaggi non letti nelle chat diverse da `except`, più le richieste in attesa. */
export function pendingElsewhere(convs: Record<string, Conv>, except: string | null): number {
  return Object.values(convs).reduce(
    (n, c) => (c.pubkey === except ? n : n + (c.status === 'incoming' ? 1 : c.unread)),
    0,
  )
}

/** Scelta della distanza: 1, 2, 5 o 10 km. */
export function RadiusPicker({ value, onChange }: { value: Radius; onChange: (r: Radius) => void }) {
  return (
    <div className="radius" role="radiogroup" aria-label={tr().common.distance}>
      {RADIUS_OPTIONS.map((r) => (
        <button
          key={r}
          type="button"
          role="radio"
          aria-checked={value === r}
          className={`chip ${value === r ? 'on' : ''}`}
          onClick={() => onChange(r)}
        >
          {r} km
        </button>
      ))}
    </div>
  )
}

export function ago(ts: number) {
  const c = tr().common
  const s = Math.max(0, Math.round((Date.now() - ts) / 1000))
  if (s < 10) return c.now
  if (s < 60) return c.secAgo(s)
  return c.minAgo(Math.round(s / 60))
}

/** Scelta della lingua: automatica (dal browser), italiano, inglese. */
export function LangPicker() {
  const { pref, t } = useI18n()
  const auto = browserLang()
  const opts: { id: LangPref; label: string }[] = [
    { id: 'auto', label: t.lang.auto(auto === 'it' ? t.lang.it : t.lang.en) },
    { id: 'it', label: t.lang.it },
    { id: 'en', label: t.lang.en },
  ]
  return (
    <div className="radius" role="radiogroup" aria-label={t.lang.label}>
      {opts.map((o) => (
        <button
          key={o.id}
          type="button"
          role="radio"
          aria-checked={pref === o.id}
          className={`chip ${pref === o.id ? 'on' : ''}`}
          onClick={() => setLangPref(o.id)}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

export function Tags({ tags }: { tags: string[] }) {
  if (!tags.length) return null
  return (
    <div className="tags">
      {tags.map((t) => (
        <span key={t} className="tag">
          {t}
        </span>
      ))}
    </div>
  )
}
