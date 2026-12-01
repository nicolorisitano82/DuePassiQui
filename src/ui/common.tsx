import { useEffect, useState, useSyncExternalStore } from 'react'
import { RADIUS_OPTIONS } from '../lib/config'
import type { Radius } from '../lib/protocol'
import { session, type Conv, type Msg } from '../lib/session'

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

/** Colore stabile derivato dalla chiave di sessione: distingue le persone senza volti né nomi. */
export function Badge({ pubkey, size = 40 }: { pubkey: string; size?: number }) {
  const hue = parseInt(pubkey.slice(0, 6), 16) % 360
  const hue2 = (hue + 50) % 360
  return (
    <div
      className="badge"
      aria-hidden
      style={{
        width: size,
        height: size,
        background: `linear-gradient(135deg, hsl(${hue} 65% 55%), hsl(${hue2} 65% 45%))`,
      }}
    />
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
  if (m.kind === 'loc') return '📍 Posizione'
  const what = m.media === 'video' ? 'Video' : 'Foto'
  return m.ttl ? `🔥 ${what} a tempo` : `${m.media === 'video' ? '🎥' : '📷'} ${what}`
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
    <div className="radius" role="radiogroup" aria-label="Distanza">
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
  const s = Math.max(0, Math.round((Date.now() - ts) / 1000))
  if (s < 10) return 'ora'
  if (s < 60) return `${s}s fa`
  return `${Math.round(s / 60)} min fa`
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
