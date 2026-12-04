import { useEffect, useMemo, useRef, useState } from 'react'
import { useI18n } from '../i18n'
import { session } from '../lib/session'
import { beaconColor, beaconSignature } from '../lib/beacon'
import { MAX_SPOT } from '../lib/config'
import { ago, useSession, useTick } from './common'
import { IconCamera, IconDice, IconPin } from './icons'

// ---------- Tracce nei luoghi ----------

export function Spots() {
  const st = useSession()
  const { t } = useI18n()
  const S = t.spots
  const [open, setOpen] = useState(false)
  const [showFound, setShowFound] = useState(false)
  const [text, setText] = useState('')
  const [days, setDays] = useState(3)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [file, setFile] = useState<File | null>(null)
  // Capsula del tempo: si apre solo da questa data (datetime-local, ora locale).
  const [capsule, setCapsule] = useState(false)
  const [openAt, setOpenAt] = useState(() => {
    const d = new Date(Date.now() + 86400_000 - new Date().getTimezoneOffset() * 60_000)
    return d.toISOString().slice(0, 16)
  })
  const fileRef = useRef<HTMLInputElement>(null)
  const preview = useMemo(() => (file ? URL.createObjectURL(file) : null), [file])
  useEffect(() => () => void (preview && URL.revokeObjectURL(preview)), [preview])
  useTick(30_000)
  const now = Date.now()
  const spots = st.spots.filter((x) => x.exp > now)

  const send = async () => {
    setBusy(true)
    setMsg(null)
    const err = await session.leaveSpot(text, days, file, capsule ? new Date(openAt).getTime() : undefined)
    setBusy(false)
    if (err) return setMsg({ ok: false, text: err })
    setText('')
    setFile(null)
    setCapsule(false)
    setOpen(false)
    setMsg({ ok: true, text: S.left })
  }

  return (
    <section className="spots">
      <h2 className="section-title">
        <IconPin size={15} /> {S.title} <span className="count">{spots.length}</span>
        {!open && (
          <button className="head-action" onClick={() => (setOpen(true), setMsg(null))}>
            {S.leave}
          </button>
        )}
      </h2>
      <p className="muted small spots-hint">{S.hint}</p>
      {st.spotAcc !== null && st.spotAcc > 60 && <p className="note small">{S.imprecise(st.spotAcc)}</p>}

      {open && (
        <div className="card spot-compose">
          <textarea value={text} maxLength={MAX_SPOT} rows={3} placeholder={S.ph} onChange={(e) => setText(e.target.value)} autoFocus />
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            hidden
            onChange={(e) => {
              setFile(e.target.files?.[0] ?? null)
              e.target.value = ''
            }}
          />
          {preview ? (
            <div className="spot-preview">
              <img src={preview} alt="" />
              <button className="pill-btn" onClick={() => setFile(null)}>
                {S.removePhoto}
              </button>
            </div>
          ) : (
            <button className="pill-btn spot-add-photo" onClick={() => fileRef.current?.click()}>
              <IconCamera size={17} /> {S.addPhoto}
            </button>
          )}
          <label className="toggle capsule-toggle">
            <input type="checkbox" checked={capsule} onChange={(e) => setCapsule(e.target.checked)} />
            <span>
              <b>{t.capsule.toggle}</b>
              <span className="muted small">{t.capsule.toggleHint}</span>
            </span>
          </label>
          {capsule && (
            <label className="field capsule-date">
              <span>{t.capsule.opensAt}</span>
              <input type="datetime-local" value={openAt} onChange={(e) => setOpenAt(e.target.value)} />
            </label>
          )}
          <div className="timer-row">
            {[1, 3, 7].map((d) => (
              <button key={d} className={`chip ${days === d ? 'on' : ''}`} onClick={() => setDays(d)}>
                {S.days(d)}
              </button>
            ))}
          </div>
          <p className="muted small">{capsule ? t.capsule.how : S.privacy}</p>
          <div className="actions">
            <button className="ghost" onClick={() => setOpen(false)}>
              {t.common.cancel}
            </button>
            <button className="primary" disabled={(!text.trim() && !file) || busy} onClick={send}>
              {busy ? (file ? S.uploading : S.locating) : S.send}
            </button>
          </div>
        </div>
      )}
      {msg && <p className={msg.ok ? 'okmsg' : 'error'}>{msg.text}</p>}

      {spots.length === 0 ? (
        !open && <p className="muted small spots-empty">{S.none}</p>
      ) : (
        spots.map((x) => (
          <div key={x.id} className={`card spot ${x.capsule ? 'capsule' : ''} ${x.capsule && !x.capsule.open ? 'locked' : ''}`}>
            {x.capsule && !x.capsule.open && (
              <div className="capsule-lock">
                <span className="capsule-icon" aria-hidden>
                  ⏳
                </span>
                <b>{Date.now() >= x.capsule.at ? t.capsule.opening : t.capsule.locked(fmtDate(x.capsule.at))}</b>
                <span className="muted small">{t.capsule.lockedHint}</span>
              </div>
            )}
            {x.capsule?.open && <p className="capsule-opened small">⏳ {t.capsule.opened(fmtDate(x.capsule.at))}</p>}
            {x.img && (
              <div className={`spot-img nosave ${x.img.state}`} onContextMenu={(e) => e.preventDefault()} onDragStart={(e) => e.preventDefault()}>
                {x.img.state === 'ready' && x.img.url ? (
                  <img src={x.img.url} alt={x.text || S.photoAlt} loading="lazy" draggable={false} />
                ) : (
                  <span className="muted small">{x.img.state === 'failed' ? S.photoGone : S.photoLoading}</span>
                )}
              </div>
            )}
            {x.text && <p className="spot-text">{x.text}</p>}
            <div className="spot-meta">
              <span className="muted small">
                {x.nick}
                {x.pubkey === session.me && ` (${S.mine})`} · {ago(x.at)}
              </span>
              {x.pubkey === session.me ? (
                <button className="link small" onClick={() => session.deleteSpot(x.id)}>
                  {S.delete}
                </button>
              ) : (
                <button className="link small" onClick={() => session.hideSpot(x.id)}>
                  {S.hide}
                </button>
              )}
            </div>
          </div>
        ))
      )}

      {st.found.length > 0 && (
        <div className="spot-found">
          <button className="link small" onClick={() => setShowFound((v) => !v)}>
            {S.found(st.found.length)}
          </button>
          {showFound && (
            <div className="spot-collection">
              {[...st.found].reverse().map((f) => (
                <p key={f.id} className="small">
                  {f.img && <IconCamera size={13} />} {f.text ? `“${f.text}”` : S.photoOnly} <span className="muted">— {f.nick}</span>
                </p>
              ))}
              <button className="link small danger" onClick={() => session.forgetFound()}>
                {S.forget}
              </button>
            </div>
          )}
        </div>
      )}
    </section>
  )
}

// ---------- Roulette ----------

export function RouletteCard() {
  const st = useSession()
  const R = useI18n().t.roulette
  useTick(3_000)
  const seeking = st.roulette && st.roulette.until > Date.now()
  const others = seeking ? session.rouletteSeekers().length : 0
  if (st.status !== 'online') return null
  return (
    <section className={`card action-row ${seeking ? 'on' : ''}`}>
      <span className={`action-icon dice ${seeking ? 'spin' : ''}`} aria-hidden>
        <IconDice size={20} />
      </span>
      <span className="action-text">
        <b>{seeking ? R.seeking : R.title}</b>
        <span>{seeking ? R.others(others) : R.hint}</span>
      </span>
      {seeking ? (
        <button className="pill-btn" onClick={() => session.setRoulette(false)}>
          {R.cancel}
        </button>
      ) : (
        <button className="pill-btn tinted" onClick={() => session.setRoulette(true)}>
          {R.start}
        </button>
      )}
    </section>
  )
}

const fmtDate = (t: number) => new Date(t).toLocaleString([], { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' })

const mmss = (ms: number) => {
  const s = Math.max(0, Math.ceil(ms / 1000))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

/** Nella chat della roulette: tempo rimasto, poi la scelta se continuare. */
export function RouletteBar({ pubkey }: { pubkey: string }) {
  const st = useSession()
  const R = useI18n().t.roulette
  useTick(1_000)
  const r = st.convs[pubkey]?.roulette
  if (!r) return null
  const left = r.until - Date.now()
  if (left > 0) {
    return (
      <div className={`roulette-bar ${left < 60_000 ? 'soon' : ''}`}>
        <span className="with-icon"><IconDice size={15} /> {R.left(mmss(left))}</span>
        <span className="roulette-progress" style={{ width: `${(left / (5 * 60_000)) * 100}%` }} />
      </div>
    )
  }
  return (
    <div className="roulette-bar decide">
      <span className="grow">{r.mine ? R.waiting : R.decide}</span>
      {!r.mine && (
        <>
          <button className="chip" onClick={() => session.rouletteKeep(pubkey, false)}>
            {R.stop}
          </button>
          <button className="chip answer" onClick={() => session.rouletteKeep(pubkey, true)}>
            {R.keep}
          </button>
        </>
      )}
    </div>
  )
}

// ---------- Faro ----------

/** Avviso nella chat: l'altra persona ha acceso il faro. */
export function BeaconBanner({ pubkey, onOpen }: { pubkey: string; onOpen: () => void }) {
  const st = useSession()
  const B = useI18n().t.beacon
  useTick(10_000)
  const until = st.beacons[pubkey]
  if (!until || until < Date.now()) return null
  return (
    <div className="beacon-banner">
      <span className="grow">✦ {B.peerBanner(st.convs[pubkey]?.profile.nick ?? '—')}</span>
      <button className="chip answer" onClick={onOpen}>
        {B.open}
      </button>
    </div>
  )
}

/** Schermo intero con i colori comuni: luminoso, sveglio, una variazione al secondo. */
export function BeaconScreen({ pubkey, onClose }: { pubkey: string; onClose: () => void }) {
  const B = useI18n().t.beacon
  const seed = useMemo(() => session.beaconSeedFor(pubkey), [pubkey])
  const sig = useMemo(() => (seed ? beaconSignature(seed) : null), [seed])
  const [now, setNow] = useState(Date.now())

  useEffect(() => {
    // Allineato all'inizio di ogni secondo, così i due telefoni cambiano insieme.
    let timer: ReturnType<typeof setTimeout>
    const tick = () => {
      setNow(Date.now())
      timer = setTimeout(tick, 1000 - (Date.now() % 1000) + 5)
    }
    tick()
    session.setBeacon(pubkey, true)
    let lock: { release: () => Promise<void> } | null = null
    const nav = navigator as Navigator & { wakeLock?: { request: (t: 'screen') => Promise<{ release: () => Promise<void> }> } }
    nav.wakeLock?.request('screen').then((l) => (lock = l)).catch(() => {})
    document.documentElement.requestFullscreen?.().catch(() => {})
    return () => {
      clearTimeout(timer)
      session.setBeacon(pubkey, false)
      void lock?.release().catch(() => {})
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => {})
    }
  }, [pubkey])

  if (!seed || !sig) return null
  const bg = beaconColor(seed, now)
  return (
    <div className="beacon" style={{ background: bg }} role="dialog" aria-label={B.title} onClick={onClose}>
      <div className="beacon-sig" style={{ background: `linear-gradient(135deg, ${sig.a} 0 50%, ${sig.b} 50% 100%)` }}>
        <span>{sig.symbol}</span>
      </div>
      <p className="beacon-text">{B.same}</p>
      <p className="beacon-small">{B.warn}</p>
      <button className="beacon-close" onClick={onClose}>
        {B.close}
      </button>
    </div>
  )
}
