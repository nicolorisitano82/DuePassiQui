import { useEffect, useState } from 'react'
import { useI18n } from '../i18n'
import { session, type SafeDate } from '../lib/session'
import { ago, ConvBadge, useSession, useTick } from './common'
import { IconLock } from './icons'

const hhmm = (t: number) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
const mapUrl = (lat: number, lon: number) =>
  `https://www.openstreetmap.org/?mlat=${lat.toFixed(6)}&mlon=${lon.toFixed(6)}#map=17/${lat.toFixed(6)}/${lon.toFixed(6)}`
const DURATIONS = [60, 120, 180]

/** Avvio dalla chat con la persona che incontro: scelta del contatto fidato e dell'orario. */
export function SafeSheet({ withKey, onClose }: { withKey: string; onClose: () => void }) {
  const st = useSession()
  const { t } = useI18n()
  const S = t.safe
  const who = st.convs[withKey]?.profile.nick ?? '—'
  const guardians = session.safeGuardians(withKey)
  const [mode, setMode] = useState<'chat' | 'link'>(guardians.length ? 'chat' : 'link')
  const [guardian, setGuardian] = useState<string | null>(guardians[0]?.pubkey ?? null)
  const [minutes, setMinutes] = useState(120)
  const [link, setLink] = useState<string | null>(null)
  if (link) return <LinkReady url={link} who={who} onClose={onClose} />
  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet group-sheet" onClick={(e) => e.stopPropagation()} role="dialog" aria-label={S.title}>
        <div className="sheet-title">{S.title}</div>
        <p className="muted small">{S.intro(who)}</p>
        <div className="timer-row" role="radiogroup" aria-label={S.guardian}>
          <button role="radio" aria-checked={mode === 'chat'} className={`chip ${mode === 'chat' ? 'on' : ''}`} onClick={() => setMode('chat')}>
            {S.modeChat}
          </button>
          <button role="radio" aria-checked={mode === 'link'} className={`chip ${mode === 'link' ? 'on' : ''}`} onClick={() => setMode('link')}>
            {S.modeLink}
          </button>
        </div>
        {mode === 'link' ? (
          <p className="muted small">{S.linkHint}</p>
        ) : guardians.length === 0 ? (
          <p className="note small">{S.noGuardians}</p>
        ) : (
          <>
            <div className="field-label">{S.guardian}</div>
            <div className="pick-list">
              {guardians.map((c) => (
                <label key={c.pubkey} className={`pick ${guardian === c.pubkey ? 'on' : ''}`}>
                  <input type="radio" name="guardian" checked={guardian === c.pubkey} onChange={() => setGuardian(c.pubkey)} />
                  <ConvBadge conv={c} size={30} />
                  <span className="grow">{c.profile.nick}</span>
                </label>
              ))}
            </div>
          </>
        )}
        <div className="field-label">{S.duration}</div>
        <div className="timer-row">
          {DURATIONS.map((m) => (
            <button key={m} className={`chip ${minutes === m ? 'on' : ''}`} onClick={() => setMinutes(m)}>
              {S.minutes(m)}
            </button>
          ))}
        </div>
        <p className="muted small">{S.how(hhmm(Date.now() + minutes * 60_000))}</p>
        <div className="actions">
          <button className="ghost" onClick={onClose}>
            {t.common.cancel}
          </button>
          <button
            className="primary"
            disabled={mode === 'chat' && !guardian}
            onClick={async () => {
              if (mode === 'link') {
                const url = await session.startSafe('link', who, minutes)
                if (url) setLink(url)
                else onClose()
                return
              }
              if (guardian) void session.startSafe(guardian, who, minutes)
              onClose()
            }}
          >
            {S.start}
          </button>
        </div>
      </div>
    </div>
  )
}

/** Link pronto: condivisione (WhatsApp, SMS…) o copia. */
function LinkReady({ url, who, onClose }: { url: string; who: string; onClose: () => void }) {
  const S = useI18n().t.safe
  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet group-sheet" onClick={(e) => e.stopPropagation()} role="dialog" aria-label={S.title}>
        <div className="sheet-title">{S.title}</div>
        <ShareLink url={url} who={who} />
        <button className="ghost" onClick={onClose}>
          {useI18n().t.call.close}
        </button>
      </div>
    </div>
  )
}

function ShareLink({ url, who }: { url: string; who: string }) {
  const S = useI18n().t.safe
  const [copied, setCopied] = useState(false)
  const text = S.shareText(who)
  return (
    <div className="safe-link">
      <p className="small">{S.linkReady}</p>
      <input readOnly value={url} onFocus={(e) => e.target.select()} />
      <div className="actions">
        <button
          className="pill-btn"
          onClick={() => void navigator.clipboard?.writeText(`${text} ${url}`).then(() => setCopied(true)).catch(() => {})}
        >
          {copied ? S.copied : S.copy}
        </button>
        {'share' in navigator && (
          <button className="pill-btn tinted" onClick={() => void navigator.share({ text, url }).catch(() => {})}>
            {S.share}
          </button>
        )}
      </div>
    </div>
  )
}

/** Nella chat con il contatto fidato (lato di chi guarda le spalle): stato e ultima posizione. */
export function SafeGuardBanner({ pubkey }: { pubkey: string }) {
  const st = useSession()
  const S = useI18n().t.safe
  useTick(15_000)
  const s = st.convs[pubkey]?.safe
  if (!s || s.role !== 'guard' || s.status === 'ok') return null
  return (
    <div className={`safe-banner ${s.status}`}>
      <span className="grow">
        <b>{s.status === 'sos' ? S.alertSos(st.convs[pubkey]?.profile.nick ?? '—') : s.status === 'late' ? S.alertLate(st.convs[pubkey]?.profile.nick ?? '—') : S.guardBar(s.withNick, hhmm(s.until))}</b>
        <span>{s.last ? S.lastFix(ago(s.last.at)) : S.noFix}</span>
      </span>
      {s.last && (
        <a className="pill-btn" href={mapUrl(s.last.lat, s.last.lon)} target="_blank" rel="noopener noreferrer">
          {S.map}
        </a>
      )}
    </div>
  )
}

/**
 * Sopra tutta l'app: la barra del mio appuntamento (Tutto ok / +30 / Aiuto) e, per chi guarda le
 * spalle, l'allarme a schermo intero quando qualcuno chiede aiuto o non conferma.
 */
export function SafeOverlay({ openChat }: { openChat: (key: string) => void }) {
  const st = useSession()
  useTick(5_000)
  const mine = session.mySafeDate()
  const [showLink, setShowLink] = useState(false)
  const alarm = Object.values(st.convs).find((c) => c.safe?.role === 'guard' && (c.safe.status === 'sos' || c.safe.status === 'late'))
  return (
    <>
      {mine && <MyBar safe={mine.safe} onLink={mine.link ? () => setShowLink(true) : undefined} />}
      {mine?.link && showLink && <LinkReady url={mine.link} who={mine.safe.withNick} onClose={() => setShowLink(false)} />}
      {alarm?.safe && <Alarm convKey={alarm.pubkey} nick={alarm.profile.nick} safe={alarm.safe} openChat={openChat} />}
    </>
  )
}

function MyBar({ safe, onLink }: { safe: SafeDate; onLink?: () => void }) {
  const S = useI18n().t.safe
  // Il contenuto scende sotto la barra invece di finirci sotto.
  useEffect(() => {
    document.documentElement.classList.add('has-safe-bar')
    return () => document.documentElement.classList.remove('has-safe-bar')
  }, [])
  const soon = Date.now() > safe.until - 10 * 60_000
  return (
    <div className={`safe-bar ${soon ? 'soon' : ''}`} role="status">
      <span className="safe-bar-text">
        <IconLock size={13} strokeWidth={2.2} /> {soon ? S.remind : S.bar(hhmm(safe.until))}
      </span>
      <span className="safe-bar-actions">
        {onLink && (
          <button className="pill-btn" onClick={onLink}>
            {S.link}
          </button>
        )}
        <button className="pill-btn sos" onClick={() => confirm(S.sosConfirm) && void session.safeSos()}>
          {S.sos}
        </button>
        <button className="pill-btn" onClick={() => session.safeExtend(30)}>
          {S.more}
        </button>
        <button className="pill-btn ok" onClick={() => session.safeOk()}>
          {S.ok}
        </button>
      </span>
    </div>
  )
}

function Alarm({ convKey, nick, safe, openChat }: { convKey: string; nick: string; safe: SafeDate; openChat: (key: string) => void }) {
  const S = useI18n().t.safe
  return (
    <div className={`safe-alarm ${safe.status}`} role="alertdialog" aria-label={safe.status === 'sos' ? S.alertSos(nick) : S.alertLate(nick)}>
      <div className="safe-alarm-card">
        <div className="safe-alarm-icon">!</div>
        <h2>{safe.status === 'sos' ? S.alertSos(nick) : S.alertLate(nick)}</h2>
        <p className="muted">{S.guardBar(safe.withNick, hhmm(safe.until))}</p>
        <p className="small">{safe.last ? S.lastFix(ago(safe.last.at)) : S.noFix}</p>
        <p className="small muted">{S.alertHint}</p>
        <div className="safe-alarm-actions">
          {safe.last && (
            <a className="primary" href={mapUrl(safe.last.lat, safe.last.lon)} target="_blank" rel="noopener noreferrer">
              {S.map}
            </a>
          )}
          <button className="pill-btn" onClick={() => void session.calls.start(convKey, false)}>
            {S.call}
          </button>
          <button className="pill-btn" onClick={() => (openChat(convKey), session.safeDismiss(convKey))}>
            {S.openChat}
          </button>
          <button className="pill-btn" onClick={() => session.safeDismiss(convKey)}>
            {S.seen}
          </button>
        </div>
      </div>
    </div>
  )
}
