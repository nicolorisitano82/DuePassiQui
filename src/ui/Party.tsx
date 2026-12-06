import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { useI18n } from '../i18n'
import { session } from '../lib/session'
import { DISCO_MAX_LISTENERS, canCaptureAudio, captureAudioLikely } from '../lib/disco'
import { BEAT_MS, PALETTES, lightColor, lightwave } from '../lib/lightwave'
import type { LightMode } from '../lib/protocol'
import { memberNick, useSession } from './common'

const disco = session.disco

export function useDisco() {
  useSyncExternalStore(disco.subscribe, disco.getRev)
  return disco.getState()
}

// ---------- Silent disco ----------

/** Nella chat del gruppo: c'è una silent disco (Ascolta) oppure sono io il DJ (comandi). */
export function DiscoBar({ gid }: { gid: string }) {
  const st = useSession()
  const D = useI18n().t.disco
  const s = useDisco()
  const known = disco.running(gid)
  const conv = st.convs[gid]
  if (s?.gid === gid && s.role === 'dj') {
    return (
      <div className="disco-bar dj">
        <span className={`disco-eq ${s.playing ? 'on' : ''}`} aria-hidden>
          <i /><i /><i /><i />
        </span>
        <span className="grow">
          <b>{s.title || D.dj}</b>
          <span>{D.listeners(s.listeners.length, DISCO_MAX_LISTENERS)}</span>
          {s.source === 'device' && <LiveLevel />}
        </span>
        {s.source === 'files' && (
          <>
            <button className="pill-btn" onClick={() => disco.togglePlay()}>
              {s.playing ? D.pause : D.play}
            </button>
            <button className="pill-btn" onClick={() => disco.next()}>
              {D.next}
            </button>
          </>
        )}
        <button className="pill-btn sos" onClick={() => disco.stop()}>
          {D.end}
        </button>
      </div>
    )
  }
  if (s?.gid === gid && s.role === 'listener') {
    return (
      <div className="disco-bar">
        <span className={`disco-eq ${s.phase === 'live' ? 'on' : ''}`} aria-hidden>
          <i /><i /><i /><i />
        </span>
        <span className="grow">
          <b>{s.phase === 'live' ? s.title || D.live : s.phase === 'failed' ? D.failed : D.joining}</b>
          <span>{D.by(conv ? memberNick(conv, s.dj) : '—')} · {D.headphones}</span>
        </span>
        <button className="pill-btn" onClick={() => disco.stop()}>
          {D.leave}
        </button>
      </div>
    )
  }
  if (!known || known.dj === session.me || s) return null
  return (
    <div className="disco-bar">
      <span className="disco-eq on" aria-hidden>
        <i /><i /><i /><i />
      </span>
      <span className="grow">
        <b>{D.running}</b>
        <span>
          {known.title} · {D.by(conv ? memberNick(conv, known.dj) : '—')}
        </span>
      </span>
      <button className="pill-btn tinted" onClick={() => void disco.join(gid)}>
        {D.listen}
      </button>
    </div>
  )
}

/**
 * DJ con l'audio del dispositivo: barra del livello del suono condiviso. Se resta muta per un
 * po', avvisa (musica in pausa, o scelta una finestra senza audio).
 */
function LiveLevel() {
  const D = useI18n().t.disco
  const bar = useRef<HTMLElement>(null)
  const [silent, setSilent] = useState(false)
  useEffect(() => {
    let raf = 0
    let quietSince = Date.now()
    let wasSilent = false
    const tick = () => {
      const v = disco.level()
      if (bar.current) bar.current.style.transform = `scaleX(${Math.max(0.02, v)})`
      if (v > 0.02) quietSince = Date.now()
      const now = Date.now() - quietSince > 5_000
      if (now !== wasSilent) setSilent((wasSilent = now))
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [])
  return (
    <>
      <span className="disco-level" aria-hidden>
        <i ref={bar} />
      </span>
      {silent && <span className="disco-silent">{D.silent}</span>}
    </>
  )
}

/** DJ: scelta dei brani (file audio del telefono) e avvio. */
export function DiscoSheet({ gid, onClose }: { gid: string; onClose: () => void }) {
  const D = useI18n().t.disco
  const ref = useRef<HTMLInputElement>(null)
  const [files, setFiles] = useState<File[]>([])
  const [err, setErr] = useState('')
  const capture = async () => {
    setErr('')
    const r = await disco.startCapture(gid, D.deviceTitle)
    if (r === 'ok') onClose()
    else if (r === 'noaudio') setErr(captureAudioLikely() ? D.noAudio : D.noAudioBrowser)
    else if (r === 'system') setErr(D.noPermission)
    else if (r === 'error') setErr(D.captureFailed)
  }
  const errRef = useCallback((el: HTMLParagraphElement | null) => el?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }), [])
  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet group-sheet" onClick={(e) => e.stopPropagation()} role="dialog" aria-label={D.title}>
        <div className="sheet-title">{D.title}</div>
        <p className="muted small">{D.hint(DISCO_MAX_LISTENERS)}</p>
        {canCaptureAudio() && (
          <>
            <button className="pill-btn tinted disco-pick" onClick={() => void capture()}>
              {D.device}
            </button>
            <p className="muted small">{captureAudioLikely() ? D.deviceHint : D.deviceBrowser}</p>
            {err && (
              <p className="error" role="alert" ref={errRef} key={err}>
                {err}
              </p>
            )}
            <div className="field-label">{D.orFiles}</div>
          </>
        )}
        <input ref={ref} type="file" accept="audio/*" multiple hidden onChange={(e) => setFiles([...(e.target.files ?? [])])} />
        <button className="pill-btn tinted disco-pick" onClick={() => ref.current?.click()}>
          {files.length ? D.picked(files.length) : D.pick}
        </button>
        {files.length > 0 && (
          <ol className="disco-tracks">
            {files.slice(0, 8).map((f) => (
              <li key={f.name}>{f.name.replace(/\.[^.]+$/, '')}</li>
            ))}
          </ol>
        )}
        <p className="muted small">{D.privacy}</p>
        <div className="actions">
          <button className="ghost" onClick={onClose}>
            {useI18n().t.common.cancel}
          </button>
          <button
            className="primary"
            disabled={!files.length}
            onClick={() => {
              void disco.start(gid, files)
              onClose()
            }}
          >
            {D.start}
          </button>
        </div>
      </div>
    </div>
  )
}

/** Audio di chi ascolta: sempre montato, così la musica continua anche cambiando schermata. */
export function DiscoAudio() {
  const s = useDisco()
  const stream = s?.role === 'listener' ? s.stream : undefined
  const ref = useCallback(
    (el: HTMLAudioElement | null) => {
      if (!el) return
      if (el.srcObject !== (stream ?? null)) el.srcObject = stream ?? null
      if (stream) void el.play().catch(() => {})
    },
    [stream],
  )
  return stream ? <audio ref={ref} autoPlay /> : null
}

// ---------- Onda di luce ----------

const MODES: LightMode[] = ['pulse', 'wave', 'sparkle']

export function LightSheet({ gid, onClose }: { gid: string; onClose: () => void }) {
  const W = useI18n().t.wave
  const [mode, setMode] = useState<LightMode>('wave')
  const [pal, setPal] = useState(0)
  const [dur, setDur] = useState(60)
  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet group-sheet" onClick={(e) => e.stopPropagation()} role="dialog" aria-label={W.title}>
        <div className="sheet-title">{W.title}</div>
        <p className="muted small">{W.hint}</p>
        <div className="field-label">{W.effect}</div>
        <div className="timer-row">
          {MODES.map((m) => (
            <button key={m} className={`chip ${mode === m ? 'on' : ''}`} onClick={() => setMode(m)}>
              {W.modes[m]}
            </button>
          ))}
        </div>
        <div className="field-label">{W.colors}</div>
        <div className="wave-palettes">
          {PALETTES.map((p, i) => (
            <button key={i} className={`wave-pal ${pal === i ? 'on' : ''}`} onClick={() => setPal(i)} aria-label={W.palette(i + 1)}>
              {p.slice(0, 4).map((c) => (
                <i key={c} style={{ background: c }} />
              ))}
            </button>
          ))}
        </div>
        <div className="field-label">{W.lasts}</div>
        <div className="timer-row">
          {[30, 60, 120].map((d) => (
            <button key={d} className={`chip ${dur === d ? 'on' : ''}`} onClick={() => setDur(d)}>
              {d < 60 ? `${d} s` : `${d / 60} min`}
            </button>
          ))}
        </div>
        <p className="muted small">{W.safety}</p>
        <div className="actions">
          <button className="ghost" onClick={onClose}>
            {useI18n().t.common.cancel}
          </button>
          <button
            className="primary"
            onClick={() => {
              session.startLightWave(gid, mode, pal, dur)
              onClose()
            }}
          >
            {W.start}
          </button>
        </div>
      </div>
    </div>
  )
}

/** Schermo intero: conto alla rovescia, poi i colori, poi si chiude da solo. */
export function LightOverlay() {
  const show = useSyncExternalStore(lightwave.subscribe, lightwave.get)
  const W = useI18n().t.wave
  const [now, setNow] = useState(Date.now())

  useEffect(() => {
    if (!show) return
    let raf = 0
    let last = 0
    const tick = (t: number) => {
      if (t - last > 120) {
        last = t
        setNow(Date.now())
        if (Date.now() > show.at + show.dur * 1000) return lightwave.stop()
      }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    let lock: { release: () => Promise<void> } | null = null
    const nav = navigator as Navigator & { wakeLock?: { request: (t: 'screen') => Promise<{ release: () => Promise<void> }> } }
    nav.wakeLock?.request('screen').then((l) => (lock = l)).catch(() => {})
    return () => {
      cancelAnimationFrame(raf)
      void lock?.release().catch(() => {})
    }
  }, [show])

  if (!show) return null
  const before = now < show.at
  const c = before ? null : lightColor(show, now)
  return (
    <div
      className={`light-overlay ${before ? 'countdown' : ''}`}
      style={c ? { background: c.color, transition: `background ${BEAT_MS * 0.4}ms ease` } : undefined}
      onClick={() => lightwave.stop()}
      role="dialog"
      aria-label={W.title}
    >
      {c && <div className="light-dim" style={{ opacity: 1 - c.level }} />}
      {before ? (
        <div className="light-count">
          <span>{Math.ceil((show.at - now) / 1000)}</span>
          <b>{W.raise}</b>
          <small>{W.tapToExit}</small>
        </div>
      ) : (
        <small className="light-exit">{W.tapToExit}</small>
      )}
    </div>
  )
}
