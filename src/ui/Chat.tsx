import { useEffect, useRef, useState } from 'react'
import { VIEW_TIMERS } from '../lib/config'
import type { ViewTimer } from '../lib/protocol'
import type { Tab } from '../App'
import { session, type Delivery, type Msg } from '../lib/session'
import { useI18n } from '../i18n'
import { Badge, Tags, msgPreview, lastMessage, pendingElsewhere, useSession, useTick } from './common'

type MediaMsg = Extract<Msg, { kind: 'media' }>

type ChatProps = {
  pubkey: string
  back: () => void
  openChat: (pk: string) => void
  goTab: (t: Tab) => void
  wide?: boolean // lista affiancata: niente freccia indietro né barra delle altre chat
}

export function Chat({ pubkey, back, openChat, goTab, wide = false }: ChatProps) {
  const st = useSession()
  const { t } = useI18n()
  const L = t.chat
  const conv = st.convs[pubkey]
  const [text, setText] = useState('')
  const [menu, setMenu] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [picked, setPicked] = useState<File | null>(null)
  const [viewing, setViewing] = useState<string | null>(null)
  const endRef = useRef<HTMLDivElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  useTick(15000)

  useEffect(() => {
    if (conv?.unread) session.markRead(pubkey)
    endRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [conv?.messages.length, conv?.unread, pubkey])

  useEffect(() => {
    if (!conv) back()
  }, [conv, back])

  if (!conv) return null
  const active = conv.status === 'active'
  const viewingMsg = viewing
    ? (conv.messages.find((m) => m.id === viewing && m.kind === 'media') as MediaMsg | undefined)
    : undefined

  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    if (!text.trim()) return
    session.sendText(pubkey, text)
    setText('')
  }

  const onPick = (f: File | undefined) => {
    if (fileRef.current) fileRef.current.value = ''
    if (f) setPicked(f)
  }

  const sendPicked = async (ttl?: ViewTimer) => {
    const f = picked
    setPicked(null)
    if (!f) return
    setBusy(f.type.startsWith('video/') ? L.preparingVideo : L.preparingPhoto)
    try {
      await session.sendMedia(pubkey, f, ttl)
    } catch (e) {
      alert((e as Error).message)
    } finally {
      setBusy(null)
    }
  }

  const shareLoc = async () => {
    if (!confirm(L.confirmLocation)) return
    setBusy(L.locating)
    await session.shareLocation(pubkey)
    setBusy(null)
  }

  const elsewhere = pendingElsewhere(st.convs, pubkey)
  const pickedVideo = !!picked?.type.startsWith('video/')

  return (
    <div className="chat">
      <header className="chat-head">
        {!wide && (
          <button className="icon back" onClick={back} aria-label={L.back}>
            ←{elsewhere > 0 && <span className="unread dot">{elsewhere}</span>}
          </button>
        )}
        <Badge pubkey={pubkey} size={32} />
        <div className="grow">
          <div className="who">{conv.profile.nick}</div>
          <div className="muted small">
            {active ? L.encrypted : conv.status === 'outgoing' ? L.waitingAccept : L.inactive}
          </div>
        </div>
        <button className="icon" onClick={() => setMenu((m) => !m)} aria-label={L.menu}>
          ⋯
        </button>
        {menu && (
          <div className="menu" onClick={() => setMenu(false)}>
            <button onClick={() => session.closeChat(pubkey)}>{L.close}</button>
            <button className="danger" onClick={() => session.block(pubkey)}>
              {L.block}
            </button>
          </div>
        )}
      </header>

      {!wide && <Switcher current={pubkey} openChat={openChat} goTab={goTab} />}

      <div className="chat-body">
        <div className="chat-intro">
          <p className="desc">{conv.profile.description}</p>
          <Tags tags={conv.profile.tags} />
        </div>
        {conv.messages.map((m) => (
          <Bubble key={m.id} m={m} pubkey={pubkey} onOpen={setViewing} />
        ))}
        {busy && <div className="sys">{busy}</div>}
        <div ref={endRef} />
      </div>

      {active && picked && (
        <div className="sheet">
          <div className="sheet-title">{L.howSend(pickedVideo)}</div>
          <div className="timer-row">
            <button className="chip" onClick={() => sendPicked()}>
              {L.normal}
            </button>
            {VIEW_TIMERS.map((t) => (
              <button key={t} className="chip hot" onClick={() => sendPicked(t)}>
                🔥 {t} s
              </button>
            ))}
          </div>
          <p className="muted small">{L.timedHint}</p>
          <button className="ghost" onClick={() => setPicked(null)}>
            {t.common.cancel}
          </button>
        </div>
      )}

      {active ? (
        <form className="composer" onSubmit={submit}>
          <button type="button" className="icon" onClick={shareLoc} title={L.shareLocation} aria-label={L.shareLocation}>
            📍
          </button>
          <button
            type="button"
            className="icon"
            onClick={() => fileRef.current?.click()}
            title={L.sendMedia}
            aria-label={L.sendMedia}
          >
            📷
          </button>
          <input
            ref={fileRef}
            type="file"
            accept="image/*,video/mp4,video/quicktime,video/webm"
            hidden
            onChange={(e) => onPick(e.target.files?.[0])}
          />
          <input
            className="grow"
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={L.messagePh}
            maxLength={2000}
          />
          <button className="primary" type="submit" disabled={!text.trim()}>
            {L.send}
          </button>
        </form>
      ) : (
        <div className="composer muted center">
          {conv.status === 'outgoing' ? L.canWriteAfter : L.ended}
        </div>
      )}

      {viewingMsg && (
        <TimedViewer pubkey={pubkey} m={viewingMsg} onClose={() => setViewing(null)} />
      )}
    </div>
  )
}

/**
 * Barra sotto l'intestazione (telefono): resti visibile, quante persone ci sono in zona
 * e accesso rapido alle altre chat, con i messaggi non letti.
 */
function Switcher({ current, openChat, goTab }: { current: string; openChat: (pk: string) => void; goTab: (t: Tab) => void }) {
  const st = useSession()
  const L = useI18n().t.chat
  const others = Object.values(st.convs)
    .filter((c) => c.pubkey !== current && c.status !== 'declined')
    .sort((a, b) => b.updatedAt - a.updatedAt)
  const nearby = Object.keys(st.peers).length // tutte le persone attive in zona, anche quelle in chat
  return (
    <nav className="switcher" aria-label={L.others}>
      <button className="sw-chip visible" onClick={() => goTab('peers')} title={L.peopleInZone}>
        <span className="live" /> {L.visible(nearby)}
      </button>
      {others.map((c) => (
        <button
          key={c.pubkey}
          className={`sw-chip ${c.status === 'incoming' ? 'request' : ''}`}
          onClick={() => (c.status === 'incoming' ? goTab('chats') : openChat(c.pubkey))}
          title={c.status === 'incoming' ? L.requestHint : msgPreview(lastMessage(c))}
        >
          <Badge pubkey={c.pubkey} size={18} />
          {c.profile.nick}
          {c.status === 'incoming' ? (
            <span className="unread">!</span>
          ) : (
            c.unread > 0 && <span className="unread">{c.unread}</span>
          )}
        </button>
      ))}
    </nav>
  )
}

const deliveryLabel: Record<Delivery, string> = { sending: '…', sent: '✓', delivered: '✓✓', failed: '!' }

function Bubble({ m, pubkey, onOpen }: { m: Msg; pubkey: string; onOpen: (id: string) => void }) {
  const L = useI18n().t.chat
  const time = new Date(m.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  if (m.from === 'system') return <div className="sys">{m.text}</div>
  return (
    <div className={`bubble ${m.from}`}>
      {m.kind === 'text' && <span className="text">{m.text}</span>}
      {m.kind === 'loc' && <LocBody m={m} />}
      {m.kind === 'media' && (m.ttl ? <TimedBody m={m} onOpen={() => onOpen(m.id)} /> : <MediaBody m={m} />)}
      <span className="time">
        {time}
        {m.delivery && (
          <span className={`tick ${m.delivery}`} title={L.delivery[m.delivery]}>
            {' '}
            {deliveryLabel[m.delivery]}
          </span>
        )}
      </span>
      {m.delivery === 'failed' && (
        <button className="link" onClick={() => session.retry(pubkey, m.id)}>
          {L.retry}
        </button>
      )}
    </div>
  )
}

const pct = (p?: number) => `${Math.round((p ?? 0) * 100)}%`

function MediaBody({ m }: { m: MediaMsg }) {
  const { t } = useI18n()
  const L = t.chat
  const mine = m.from === 'me'
  const label = m.media === 'video' ? t.common.video : t.common.photo
  return (
    <div className="xfer">
      {m.url &&
        (m.media === 'video' ? (
          <video src={m.url} controls playsInline preload="metadata" className={m.state === 'loading' ? 'dim' : ''} />
        ) : (
          <img className={m.state === 'loading' ? 'dim' : ''} src={m.url} alt={L.shared(label)} />
        ))}
      {m.state === 'loading' && (
        <span className="text">
          {m.media === 'video' ? '🎥' : '📷'} {mine ? L.uploading : L.downloading(pct(m.progress))}
        </span>
      )}
      {m.state === 'failed' && <span className="text">⚠️ {m.note ?? L.unavailable(label)}</span>}
      {m.state === 'ready' && m.note && <span className="small muted-on">{m.note}</span>}
    </div>
  )
}

function TimedBody({ m, onOpen }: { m: MediaMsg; onOpen: () => void }) {
  const { t } = useI18n()
  const L = t.chat
  const what = m.media === 'video' ? t.common.video : t.common.photo
  if (m.from === 'me') {
    return (
      <span className="text">
        {L.timedSent(what, m.ttl ?? 0)}
        <br />
        <span className="small muted-on">
          {m.state === 'loading'
            ? L.uploading
            : m.state === 'failed'
              ? (m.note ?? L.sendFailed)
              : m.seen
                ? L.opened(what)
                : L.notOpened(what)}
        </span>
      </span>
    )
  }
  if (m.opened) return <span className="text muted-on">{L.seenByMe(what)}</span>
  if (m.state === 'failed') return <span className="text">⚠️ {m.note ?? L.unavailable(what)}</span>
  if (m.state === 'loading') return <span className="text">{L.timedDownloading(what, pct(m.progress))}</span>
  return (
    <button className="timed-open" onClick={onOpen}>
      <span>
        🔥 <b>{L.timedLabel(what)}</b> · {m.ttl} s
      </span>
      <span className="small muted-on">{L.tapToView}</span>
    </button>
  )
}

/** Visualizzazione a schermo intero di un contenuto a tempo, con conto alla rovescia. */
function TimedViewer({ pubkey, m, onClose }: { pubkey: string; m: MediaMsg; onClose: () => void }) {
  const L = useI18n().t.chat
  const [until, setUntil] = useState<number | null>(m.viewingUntil ?? null)
  const [, setNow] = useState(0)

  useEffect(() => {
    const u = session.openTimed(pubkey, m.id)
    if (!u) return onClose()
    setUntil(u)
    const tick = setInterval(() => setNow(Date.now()), 250)
    // Uscire dall'app distrugge il contenuto: niente "pausa" per ritornarci dopo.
    const onHide = () => document.visibilityState === 'hidden' && close()
    document.addEventListener('visibilitychange', onHide)
    return () => {
      clearInterval(tick)
      document.removeEventListener('visibilitychange', onHide)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    if (m.opened) onClose()
  }, [m.opened, onClose])

  const close = () => {
    session.expireTimed(pubkey, m.id)
    onClose()
  }

  const left = until ? Math.max(0, Math.ceil((until - Date.now()) / 1000)) : m.ttl
  const block = (e: React.SyntheticEvent) => e.preventDefault()

  return (
    <div className="viewer" onClick={close} onContextMenu={block}>
      <div className="viewer-count">{left}</div>
      {m.url &&
        (m.media === 'video' ? (
          <video
            src={m.url}
            autoPlay
            playsInline
            disablePictureInPicture
            controlsList="nodownload noplaybackrate noremoteplayback"
            onContextMenu={block}
          />
        ) : (
          <img src={m.url} alt="" draggable={false} onContextMenu={block} />
        ))}
      <div className="viewer-hint">{L.tapToClose}</div>
    </div>
  )
}

function LocBody({ m }: { m: Extract<Msg, { kind: 'loc' }> }) {
  const L = useI18n().t.chat
  const expired = Date.now() > m.exp
  if (expired) return <span className="text muted">{L.locExpired}</span>
  const until = new Date(m.exp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  const url = `https://www.openstreetmap.org/?mlat=${m.lat.toFixed(6)}&mlon=${m.lon.toFixed(6)}#map=18/${m.lat.toFixed(6)}/${m.lon.toFixed(6)}`
  return (
    <span className="text">
      {L.locValid(Math.round(m.acc), until)}
      <br />
      <a href={url} target="_blank" rel="noopener noreferrer">
        {L.openMap}
      </a>
    </span>
  )
}
