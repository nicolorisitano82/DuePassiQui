import { useEffect, useRef, useState } from 'react'
import { useI18n } from '../i18n'
import { getUserMediaPreferred } from '../lib/media'
import { MAX_VOICE_S } from '../lib/protocol'
import { session, type Msg } from '../lib/session'
import { IconMic } from './icons'

/** Formato di registrazione: Opus in WebM dove c'è, altrimenti AAC in MP4 (Safari). */
function pickMime(): string {
  if (typeof MediaRecorder === 'undefined') return ''
  for (const m of ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4;codecs=mp4a.40.2', 'audio/mp4', 'audio/ogg;codecs=opus']) {
    if (MediaRecorder.isTypeSupported(m)) return m
  }
  return ''
}

const CANCEL_PX = 80
const MIN_MS = 600

const fmt = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`

/**
 * Tieni premuto per registrare, rilascia per inviare, trascina a sinistra per annullare.
 * Massimo 60 s: allo scadere si invia da solo.
 */
export function VoiceButton({ pubkey }: { pubkey: string }) {
  const L = useI18n().t.voice
  const [rec, setRec] = useState<{ start: number; cancel: boolean } | null>(null)
  const [hint, setHint] = useState(false)
  const [, tick] = useState(0)
  const r = useRef<{ mr: MediaRecorder; stream: MediaStream; chunks: Blob[]; x: number; start: number; cancel: boolean; timer?: ReturnType<typeof setTimeout> } | null>(null)
  const pending = useRef(false)

  useEffect(() => {
    if (!rec) return
    const id = setInterval(() => tick((n) => n + 1), 250)
    return () => clearInterval(id)
  }, [rec])

  useEffect(() => () => r.current?.stream.getTracks().forEach((t) => t.stop()), [])

  const start = async (x: number) => {
    if (r.current || pending.current) return
    pending.current = true
    let stream: MediaStream
    try {
      stream = await getUserMediaPreferred(true, false)
    } catch {
      pending.current = false
      alert(L.micError)
      return
    }
    pending.current = false
    const mime = pickMime()
    let mr: MediaRecorder
    try {
      mr = new MediaRecorder(stream, mime ? { mimeType: mime, audioBitsPerSecond: 32_000 } : undefined)
    } catch {
      stream.getTracks().forEach((t) => t.stop())
      alert(L.unsupported)
      return
    }
    const cur = { mr, stream, chunks: [] as Blob[], x, start: Date.now(), cancel: false, timer: undefined as ReturnType<typeof setTimeout> | undefined }
    mr.ondataavailable = (e) => e.data.size && cur.chunks.push(e.data)
    mr.onstop = () => {
      stream.getTracks().forEach((t) => t.stop())
      const ms = Date.now() - cur.start
      if (cur.cancel) return
      if (ms < MIN_MS) return setHint(true)
      const blob = new Blob(cur.chunks, { type: (mr.mimeType || mime || 'audio/webm').split(';')[0] })
      void session.sendVoice(pubkey, blob, Math.min(MAX_VOICE_S, ms / 1000))
    }
    mr.start(250)
    cur.timer = setTimeout(() => stop(), MAX_VOICE_S * 1000)
    r.current = cur
    setHint(false)
    setRec({ start: cur.start, cancel: false })
  }

  const stop = (cancel = false) => {
    const cur = r.current
    if (!cur) return
    r.current = null
    clearTimeout(cur.timer)
    cur.cancel = cancel || cur.cancel
    if (cur.mr.state !== 'inactive') cur.mr.stop()
    else cur.stream.getTracks().forEach((t) => t.stop())
    setRec(null)
  }

  const move = (x: number) => {
    const cur = r.current
    if (!cur) return
    const cancel = cur.x - x > CANCEL_PX
    if (cancel !== cur.cancel) {
      cur.cancel = cancel
      setRec((s) => (s ? { ...s, cancel } : s))
    }
  }

  const secs = rec ? (Date.now() - rec.start) / 1000 : 0
  return (
    <>
      {rec && (
        <div className={`voice-rec ${rec.cancel ? 'cancel' : ''}`} role="status">
          <span className="rec-dot" />
          <span className="rec-time">{fmt(secs)}</span>
          <span className="grow small">{rec.cancel ? L.releaseCancel : L.slideCancel}</span>
        </div>
      )}
      {hint && !rec && <div className="voice-hint small">{L.hold}</div>}
      <button
        type="button"
        className={`send voice-btn ${rec ? 'on' : ''}`}
        aria-label={L.record}
        title={L.hold}
        onPointerDown={(e) => {
          e.preventDefault()
          try {
            e.currentTarget.setPointerCapture(e.pointerId) // il dito può uscire dal pulsante senza perdere la registrazione
          } catch {
            /* puntatore non catturabile */
          }
          void start(e.clientX)
        }}
        onPointerMove={(e) => move(e.clientX)}
        onPointerUp={() => stop()}
        onPointerCancel={() => stop(true)}
        onContextMenu={(e) => e.preventDefault()}
      >
        <IconMic size={18} />
      </button>
    </>
  )
}

/** Bolla del vocale: play/pausa, avanzamento, durata. */
export function VoiceBody({ m }: { m: Extract<Msg, { kind: 'media' }> }) {
  const L = useI18n().t
  const audio = useRef<HTMLAudioElement>(null)
  const [playing, setPlaying] = useState(false)
  const [pos, setPos] = useState(0)
  const [dur, setDur] = useState(m.duration ?? 0)
  if (m.state === 'loading' && !m.url) {
    return <span className="text small">{m.from === 'me' ? L.chat.uploading : L.chat.downloading(`${Math.round((m.progress ?? 0) * 100)}%`)}</span>
  }
  if (m.state === 'failed') return <span className="text small">{m.note ?? L.chat.unavailable(L.common.voice)}</span>
  const toggle = () => {
    const a = audio.current
    if (!a) return
    if (a.paused) void a.play().catch(() => {})
    else a.pause()
  }
  const total = dur || m.duration || 0
  return (
    <span className="voice">
      <audio
        ref={audio}
        src={m.url}
        preload="metadata"
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => (setPlaying(false), setPos(0))}
        onTimeUpdate={(e) => setPos(e.currentTarget.currentTime)}
        onLoadedMetadata={(e) => Number.isFinite(e.currentTarget.duration) && setDur(e.currentTarget.duration)}
      />
      <button type="button" className="voice-play" onClick={toggle} aria-label={playing ? L.voice.pause : L.voice.play} disabled={!m.url}>
        {playing ? '❚❚' : '▶'}
      </button>
      <span
        className="voice-track"
        onClick={(e) => {
          const a = audio.current
          if (!a || !total) return
          const rect = e.currentTarget.getBoundingClientRect()
          a.currentTime = ((e.clientX - rect.left) / rect.width) * total
        }}
      >
        <span className="voice-fill" style={{ width: `${total ? Math.min(100, (pos / total) * 100) : 0}%` }} />
      </span>
      <span className="voice-time">{fmt(playing || pos ? pos : total)}</span>
    </span>
  )
}
