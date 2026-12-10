import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { orbs } from '../three/orbs'
import { RADIUS_OPTIONS } from '../lib/config'
import type { Radius } from '../lib/protocol'
import { session, type Conv, type Msg } from '../lib/session'
import { browserLang, setLangPref, tr, useI18n, type LangPref } from '../i18n'
import { IconLock } from './icons'
import type { BizKind } from '../lib/biz'
import { ONLINE_MS, useShowOnline } from '../lib/online'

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

/**
 * Avatar di un gruppo: le sfere di (fino a) tre membri, raccolte in un cerchio.
 * Per un gruppo senza altri membri, la sfera dell'id del gruppo.
 */
export function GroupBadge({ conv, size = 46 }: { conv: Conv; size?: number }) {
  const me = session.me
  const others = (conv.group?.members ?? []).filter((m) => m.pk !== me).slice(0, 3)
  if (!others.length) return <Badge pubkey={conv.pubkey} size={size} />
  const small = Math.round(size * (others.length === 1 ? 1 : others.length === 2 ? 0.62 : 0.54))
  const spots =
    others.length === 1
      ? [[0, 0]]
      : others.length === 2
        ? [[0, 0], [size - small, size - small]]
        : [[(size - small) / 2, 0], [0, size - small], [size - small, size - small]]
  return (
    <div className="group-badge" style={{ width: size, height: size }} aria-hidden>
      {others.map((m, i) => (
        <span key={m.pk} style={{ left: spots[i][0], top: spots[i][1] }}>
          <Badge pubkey={m.pk} size={small} />
        </span>
      ))}
    </div>
  )
}

const BIZ_EMOJI: Record<BizKind, string> = {
  bar: '☕', food: '🍽️', shop: '🛍️', beauty: '💇', health: '⚕️', sport: '🏋️', culture: '🎭', lodging: '🛏️', service: '🛠️', other: '🏪',
}

/** Avatar di un'attività: icona della categoria, in un quadrato (le persone hanno il cerchio). */
export function BizBadge({ kind, size = 46 }: { kind: BizKind; size?: number }) {
  return (
    <span className="biz-badge" style={{ width: size, height: size, fontSize: Math.round(size * 0.5) }} aria-hidden>
      {BIZ_EMOJI[kind]}
    </span>
  )
}

/** Avatar di una conversazione: persona o gruppo. */
export function ConvBadge({ conv, size = 46 }: { conv: Conv; size?: number }) {
  if (conv.biz) return <BizBadge kind={conv.biz.kind} size={size} />
  if (conv.secret) {
    return (
      <span className="secret-badge" style={{ width: size, height: size }}>
        <Badge pubkey={conv.secret.peer} size={size} />
        <span className="secret-lock" aria-hidden>
          <IconLock size={Math.max(9, Math.round(size * 0.36))} strokeWidth={2.6} />
        </span>
        <OnlineDot conv={conv} size={size} />
      </span>
    )
  }
  if (conv.group) return <GroupBadge conv={conv} size={size} />
  return (
    <span className="badge-wrap" style={{ width: size, height: size }}>
      <Badge pubkey={conv.pubkey} size={size} />
      <OnlineDot conv={conv} size={size} />
    </span>
  )
}

/** La persona di questa chat è online adesso (segnale recente). Spento se ho nascosto il mio stato. */
export function useIsOnline(conv: Conv | undefined): boolean {
  const st = useSession()
  const show = useShowOnline()
  if (!conv || !show || conv.status !== 'active' || conv.group || conv.biz) return false
  const at = st.online[conv.secret?.peer ?? conv.pubkey] ?? 0
  return at > 0 && Date.now() - at < ONLINE_MS
}

function OnlineDot({ conv, size }: { conv: Conv; size: number }) {
  const on = useIsOnline(conv)
  if (!on) return null
  const d = Math.max(9, Math.round(size * 0.28))
  return <span className="online-dot" style={{ width: d, height: d }} aria-label={tr().chat.online} />
}

/** Nickname di un membro del gruppo (o di chi ha scritto). */
export function memberNick(conv: Conv, pk?: string): string {
  if (!pk) return ''
  return conv.group?.members.find((m) => m.pk === pk)?.n ?? conv.group?.invited.find((m) => m.pk === pk)?.n ?? '—'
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
  if (m.kind === 'meet') return tr().meet.preview(m.place)
  if (m.kind === 'menu') return `📋 ${m.cat.title}`
  if (m.kind === 'file') return `${m.count ? '📁' : '📎'} ${m.name}`
  if (m.media === 'audio') return c.voice
  if (m.media === 'pdf') return `📄 ${m.name ?? c.pdf}`
  const what = m.gif ? 'GIF' : m.media === 'video' ? c.video : c.photo
  return m.ttl ? c.timed(what) : what
}

/** Anteprima con l'autore: "Tu: …" o, nei gruppi, "Alba: …". */
export function convPreview(c: Conv, m: Msg | undefined): string {
  if (!m) return ''
  const who = m.from === 'me' ? tr().common.you : c.group && m.from === 'them' && m.author ? `${memberNick(c, m.author)}: ` : ''
  return who + msgPreview(m)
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

/** Scelta della distanza: 1, 2, 5, 10 o 20 km. */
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
  if (s < 3600) return c.minAgo(Math.round(s / 60))
  if (s < 20 * 3600) return c.hAgo(Math.round(s / 3600))
  if (s < 48 * 3600) return c.yesterday
  return new Date(ts).toLocaleDateString([], { day: 'numeric', month: 'short' })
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
