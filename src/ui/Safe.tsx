import { useEffect, useState } from 'react'
import { useI18n } from '../i18n'
import { HOME_ASK_MS, HOME_QUIET_MS, safeAlarmTitle, session, type SafeDate } from '../lib/session'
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
                  <span className="pick-check" aria-hidden />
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
function LinkReady({ url, who, home, onClose }: { url: string; who: string; home?: boolean; onClose: () => void }) {
  const { t } = useI18n()
  const title = home ? t.home.title : t.safe.title
  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet group-sheet" onClick={(e) => e.stopPropagation()} role="dialog" aria-label={title}>
        <div className="sheet-title">{title}</div>
        <ShareLink url={url} text={home ? t.home.shareText : t.safe.shareText(who)} />
        <button className="ghost" onClick={onClose}>
          {useI18n().t.call.close}
        </button>
      </div>
    </div>
  )
}

const ETAS = [15, 30, 45, 60]

/** Rientro sicuro: contatto, arrivo previsto, riconoscimento dell'arrivo, aiuto da chi è vicino. */
export function HomeSheet({ onClose }: { onClose: () => void }) {
  useSession()
  const { t } = useI18n()
  const S = t.safe
  const H = t.home
  const guardians = session.safeGuardians()
  const [mode, setMode] = useState<'chat' | 'link'>(guardians.length ? 'chat' : 'link')
  const [guardian, setGuardian] = useState<string | null>(guardians[0]?.pubkey ?? null)
  const [minutes, setMinutes] = useState(30)
  const home = session.homePlace()
  const [auto, setAuto] = useState(true)
  const [saving, setSaving] = useState(false)
  const helpersN = session.nearbyHelpers().length
  const [helpers, setHelpers] = useState(true)
  const [link, setLink] = useState<string | null>(null)
  if (link) return <LinkReady url={link} who="" home onClose={onClose} />
  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet group-sheet" onClick={(e) => e.stopPropagation()} role="dialog" aria-label={H.title}>
        <div className="sheet-title">{H.title}</div>
        <p className="muted small">{H.intro}</p>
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
          <div className="pick-list">
            {guardians.map((c) => (
              <label key={c.pubkey} className={`pick ${guardian === c.pubkey ? 'on' : ''}`}>
                <input type="radio" name="guardian" checked={guardian === c.pubkey} onChange={() => setGuardian(c.pubkey)} />
                <span className="pick-check" aria-hidden />
                <ConvBadge conv={c} size={30} />
                <span className="grow">{c.profile.nick}</span>
              </label>
            ))}
          </div>
        )}
        <div className="field-label">{H.eta}</div>
        <div className="timer-row">
          {ETAS.map((m) => (
            <button key={m} className={`chip ${minutes === m ? 'on' : ''}`} onClick={() => setMinutes(m)}>
              {S.minutes(m)}
            </button>
          ))}
        </div>
        <div className="home-opts">
          {home ? (
            <label className="toggle">
              <input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} />
              <span>
                <b>{H.auto}</b>
                <small className="muted">
                  {H.homeSaved} ·{' '}
                  <button className="link small" onClick={() => session.forgetHome()}>
                    {H.forgetHome}
                  </button>
                </small>
              </span>
            </label>
          ) : (
            <p className="muted small">{H.autoNoHome}</p>
          )}
          {helpersN > 0 && (
            <label className="toggle">
              <input type="checkbox" checked={helpers} onChange={(e) => setHelpers(e.target.checked)} />
              <span>
                <b>{H.helpers}</b>
                <small className="muted">
                  {H.helpersN(helpersN)} · {H.helpersHint}
                </small>
              </span>
            </label>
          )}
        </div>
        <p className="muted small">{H.how(hhmm(Date.now() + minutes * 60_000))}</p>
        <p className="muted small">{H.keepOpen}</p>
        <div className="actions">
          <button className="ghost" onClick={onClose}>
            {t.common.cancel}
          </button>
          <button
            className="primary"
            disabled={mode === 'chat' && !guardian}
            onClick={async () => {
              const opts = { auto: auto && !!home, helpers: helpers && helpersN > 0 }
              if (mode === 'link') {
                const url = await session.startHome('link', minutes, opts)
                if (url) setLink(url)
                else onClose()
                return
              }
              if (guardian) void session.startHome(guardian, minutes, opts)
              onClose()
            }}
          >
            {H.start}
          </button>
        </div>
        <button
          className="link small home-save"
          disabled={saving}
          onClick={async () => {
            setSaving(true)
            await session.saveHomeHere()
            setSaving(false)
          }}
        >
          {saving ? H.savingHome : H.saveHome}
        </button>
        <p className="muted small">{H.homePrivacy}</p>
      </div>
    </div>
  )
}

function ShareLink({ url, text }: { url: string; text: string }) {
  const S = useI18n().t.safe
  const [copied, setCopied] = useState(false)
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
  const H = useI18n().t.home
  const s = st.convs[pubkey]?.safe
  if (!s || s.role !== 'guard' || s.status === 'ok') return null
  const nick = st.convs[pubkey]?.profile.nick ?? '—'
  const quiet = s.mode === 'home' && s.status === 'active' ? Date.now() - (s.last?.at ?? s.startedAt) : 0
  return (
    <div className={`safe-banner ${s.status} ${quiet > HOME_QUIET_MS ? 'quiet' : ''}`}>
      <span className="grow">
        <b>{s.status !== 'active' ? safeAlarmTitle(nick, s) : guardLine(s, S, H)}</b>
        <span>
          {quiet > HOME_QUIET_MS ? H.quiet(Math.floor(quiet / 60_000)) : s.last ? S.lastFix(ago(s.last.at)) : S.noFix}
        </span>
      </span>
      {s.last && (
        <a className="pill-btn" href={mapUrl(s.last.lat, s.last.lon)} target="_blank" rel="noopener noreferrer">
          {S.map}
        </a>
      )}
    </div>
  )
}

type SafeT = ReturnType<typeof useI18n>['t']['safe']
type HomeT = ReturnType<typeof useI18n>['t']['home']
/** Riga di stato per il contatto: appuntamento, rientro o aiuto qui vicino. */
function guardLine(s: SafeDate, S: SafeT, H: HomeT) {
  if (s.nearbyHelp) return H.helpBar
  return s.mode === 'home' ? H.guardBar(hhmm(s.until)) : S.guardBar(s.withNick, hhmm(s.until))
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
      {mine?.safe.mode === 'home' && <KeepAwake />}
      {mine?.safe.asked && <StillPrompt asked={mine.safe.asked} />}
      {mine?.link && showLink && <LinkReady url={mine.link} who={mine.safe.withNick} home={mine.safe.mode === 'home'} onClose={() => setShowLink(false)} />}
      {alarm?.safe && <Alarm convKey={alarm.pubkey} nick={alarm.profile.nick} safe={alarm.safe} openChat={openChat} />}
    </>
  )
}

/** Rientro: schermo acceso finché non arrivi (il sistema non sospende l'app e le posizioni continuano). */
function KeepAwake() {
  useEffect(() => {
    let lock: WakeLockSentinel | null = null
    let alive = true
    const get = () => {
      if (document.visibilityState !== 'visible' || !('wakeLock' in navigator)) return
      void navigator.wakeLock
        .request('screen')
        .then((l) => (alive ? (lock = l) : void l.release()))
        .catch(() => {})
    }
    get()
    document.addEventListener('visibilitychange', get)
    return () => {
      alive = false
      document.removeEventListener('visibilitychange', get)
      void lock?.release().catch(() => {})
    }
  }, [])
  return null
}

/** Dopo una sosta lunga: "Tutto ok?" con il conto alla rovescia; senza risposta parte l'aiuto. */
function StillPrompt({ asked }: { asked: number }) {
  const H = useI18n().t.home
  const S = useI18n().t.safe
  useTick(1000)
  const left = Math.max(0, Math.ceil((asked + HOME_ASK_MS - Date.now()) / 1000))
  useEffect(() => {
    try {
      navigator.vibrate?.([300, 150, 300])
    } catch {
      /* non supportato */
    }
  }, [])
  return (
    <div className="safe-alarm still" role="alertdialog" aria-label={H.stillTitle}>
      <div className="safe-alarm-card">
        <div className="safe-alarm-icon">?</div>
        <h2>{H.stillTitle}</h2>
        <p className="muted">{H.stillText}</p>
        <p className="still-left">{H.stillLeft(left)}</p>
        <div className="safe-alarm-actions">
          <button className="primary big" onClick={() => session.homeStillOk()}>
            {H.stillOk}
          </button>
          <button className="pill-btn sos" onClick={() => void session.safeSos()}>
            {S.sos}
          </button>
        </div>
      </div>
    </div>
  )
}

function MyBar({ safe, onLink }: { safe: SafeDate; onLink?: () => void }) {
  const S = useI18n().t.safe
  const H = useI18n().t.home
  const home = safe.mode === 'home'
  // Il contenuto scende sotto la barra invece di finirci sotto.
  useEffect(() => {
    document.documentElement.classList.add('has-safe-bar')
    return () => document.documentElement.classList.remove('has-safe-bar')
  }, [])
  const soon = Date.now() > safe.until - 10 * 60_000
  return (
    <div className={`safe-bar ${soon ? 'soon' : ''}`} role="status">
      <span className="safe-bar-text">
        <IconLock size={13} strokeWidth={2.2} />{' '}
        {soon ? S.remind : home ? (safe.dest ? H.barAuto : H.bar(hhmm(safe.until))) : S.bar(hhmm(safe.until))}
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
        <button className="pill-btn" onClick={() => session.safeExtend(home ? 15 : 30)}>
          {home ? '+15 min' : S.more}
        </button>
        <button className="pill-btn ok" onClick={() => session.safeOk()}>
          {home ? H.arrived : S.ok}
        </button>
      </span>
    </div>
  )
}

function Alarm({ convKey, nick, safe, openChat }: { convKey: string; nick: string; safe: SafeDate; openChat: (key: string) => void }) {
  const S = useI18n().t.safe
  const H = useI18n().t.home
  const title = safeAlarmTitle(nick, safe)
  return (
    <div className={`safe-alarm ${safe.status}`} role="alertdialog" aria-label={title}>
      <div className="safe-alarm-card">
        <div className="safe-alarm-icon">!</div>
        <h2>{title}</h2>
        <p className="muted">{guardLine(safe, S, H)}</p>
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
