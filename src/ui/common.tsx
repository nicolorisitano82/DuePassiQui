import { useEffect, useState, useSyncExternalStore } from 'react'
import { session } from '../lib/session'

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

export function shortId(pubkey: string) {
  return pubkey.slice(0, 4).toUpperCase()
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
