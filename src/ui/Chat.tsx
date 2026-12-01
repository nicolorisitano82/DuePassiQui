import { useEffect, useRef, useState } from 'react'
import { VIEW_TIMERS } from '../lib/config'
import type { ViewTimer } from '../lib/protocol'
import type { Tab } from '../App'
import { session, type Delivery, type Msg } from '../lib/session'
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
    setBusy(f.type.startsWith('video/') ? 'Preparo il video…' : 'Preparo la foto…')
    try {
      await session.sendMedia(pubkey, f, ttl)
    } catch (e) {
      alert((e as Error).message)
    } finally {
      setBusy(null)
    }
  }

  const shareLoc = async () => {
    if (!confirm('Condividere la tua posizione precisa con questa persona per 30 minuti?')) return
    setBusy('Rilevo la posizione…')
    await session.shareLocation(pubkey)
    setBusy(null)
  }

  const elsewhere = pendingElsewhere(st.convs, pubkey)
  const pickedKind = picked?.type.startsWith('video/') ? 'il video' : 'la foto'

  return (
    <div className="chat">
      <header className="chat-head">
        {!wide && (
          <button className="icon back" onClick={back} aria-label="Torna alla lista">
            ←{elsewhere > 0 && <span className="unread dot">{elsewhere}</span>}
          </button>
        )}
        <Badge pubkey={pubkey} size={32} />
        <div className="grow">
          <div className="who">{conv.profile.nick}</div>
          <div className="muted small">
            {active ? 'Cifrata end-to-end' : conv.status === 'outgoing' ? 'In attesa che accetti' : 'Non attiva'}
          </div>
        </div>
        <button className="icon" onClick={() => setMenu((m) => !m)} aria-label="Menu">
          ⋯
        </button>
        {menu && (
          <div className="menu" onClick={() => setMenu(false)}>
            <button onClick={() => session.closeChat(pubkey)}>Chiudi chat</button>
            <button className="danger" onClick={() => session.block(pubkey)}>
              Blocca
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
          <div className="sheet-title">Come vuoi inviare {pickedKind}?</div>
          <div className="timer-row">
            <button className="chip" onClick={() => sendPicked()}>
              Normale
            </button>
            {VIEW_TIMERS.map((t) => (
              <button key={t} className="chip hot" onClick={() => sendPicked(t)}>
                🔥 {t} s
              </button>
            ))}
          </div>
          <p className="muted small">
            A tempo: si apre una sola volta e sparisce dopo i secondi scelti (un video resta visibile almeno per
            tutta la sua durata). Nessuna app può impedire uno screenshot o una foto allo schermo.
          </p>
          <button className="ghost" onClick={() => setPicked(null)}>
            Annulla
          </button>
        </div>
      )}

      {active ? (
        <form className="composer" onSubmit={submit}>
          <button type="button" className="icon" onClick={shareLoc} title="Condividi posizione" aria-label="Condividi posizione">
            📍
          </button>
          <button
            type="button"
            className="icon"
            onClick={() => fileRef.current?.click()}
            title="Invia foto o video"
            aria-label="Invia foto o video"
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
            placeholder="Scrivi un messaggio"
            maxLength={2000}
          />
          <button className="primary" type="submit" disabled={!text.trim()}>
            Invia
          </button>
        </form>
      ) : (
        <div className="composer muted center">
          {conv.status === 'outgoing' ? 'Potrai scrivere quando accetterà.' : 'Chat terminata.'}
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
  const others = Object.values(st.convs)
    .filter((c) => c.pubkey !== current && c.status !== 'declined')
    .sort((a, b) => b.updatedAt - a.updatedAt)
  const nearby = Object.keys(st.peers).length // tutte le persone attive in zona, anche quelle in chat
  return (
    <nav className="switcher" aria-label="Altre chat">
      <button className="sw-chip visible" onClick={() => goTab('peers')} title="Persone in zona">
        <span className="live" /> Visibile · {nearby} in zona
      </button>
      {others.map((c) => (
        <button
          key={c.pubkey}
          className={`sw-chip ${c.status === 'incoming' ? 'request' : ''}`}
          onClick={() => (c.status === 'incoming' ? goTab('chats') : openChat(c.pubkey))}
          title={c.status === 'incoming' ? 'Richiesta: apri la tab Chat per accettare' : msgPreview(lastMessage(c))}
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
const deliveryTitle: Record<Delivery, string> = {
  sending: 'Invio in corso',
  sent: 'Inviato ai relay',
  delivered: 'Ricevuto',
  failed: 'Non consegnato',
}

function Bubble({ m, pubkey, onOpen }: { m: Msg; pubkey: string; onOpen: (id: string) => void }) {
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
          <span className={`tick ${m.delivery}`} title={deliveryTitle[m.delivery]}>
            {' '}
            {deliveryLabel[m.delivery]}
          </span>
        )}
      </span>
      {m.delivery === 'failed' && (
        <button className="link" onClick={() => session.retry(pubkey, m.id)}>
          Non consegnato · Riprova
        </button>
      )}
    </div>
  )
}

const pct = (p?: number) => `${Math.round((p ?? 0) * 100)}%`

function MediaBody({ m }: { m: MediaMsg }) {
  const mine = m.from === 'me'
  const label = m.media === 'video' ? 'Video' : 'Foto'
  return (
    <div className="xfer">
      {m.url &&
        (m.media === 'video' ? (
          <video src={m.url} controls playsInline preload="metadata" className={m.state === 'loading' ? 'dim' : ''} />
        ) : (
          <img className={m.state === 'loading' ? 'dim' : ''} src={m.url} alt={`${label} condivisa`} />
        ))}
      {m.state === 'loading' && (
        <span className="text">
          {m.media === 'video' ? '🎥' : '📷'} {mine ? 'Cifro e carico…' : `Scarico e decifro… ${pct(m.progress)}`}
        </span>
      )}
      {m.state === 'failed' && <span className="text">⚠️ {m.note ?? `${label} non disponibile.`}</span>}
      {m.state === 'ready' && m.note && <span className="small muted-on">{m.note}</span>}
    </div>
  )
}

function TimedBody({ m, onOpen }: { m: MediaMsg; onOpen: () => void }) {
  const what = m.media === 'video' ? 'Video' : 'Foto'
  if (m.from === 'me') {
    return (
      <span className="text">
        🔥 {what} a tempo · {m.ttl} s
        <br />
        <span className="small muted-on">
          {m.state === 'loading'
            ? 'Cifro e carico…'
            : m.state === 'failed'
              ? (m.note ?? 'Invio non riuscito.')
              : m.seen
                ? 'Aperta'
                : 'Non ancora aperta'}
        </span>
      </span>
    )
  }
  if (m.opened) return <span className="text muted-on">🔥 {what} vista</span>
  if (m.state === 'failed') return <span className="text">⚠️ {m.note ?? `${what} non disponibile.`}</span>
  if (m.state === 'loading') return <span className="text">🔥 {what} a tempo · scarico {pct(m.progress)}</span>
  return (
    <button className="timed-open" onClick={onOpen}>
      <span>
        🔥 <b>{what} a tempo</b> · {m.ttl} s
      </span>
      <span className="small muted-on">Tocca per vedere (una sola volta)</span>
    </button>
  )
}

/** Visualizzazione a schermo intero di un contenuto a tempo, con conto alla rovescia. */
function TimedViewer({ pubkey, m, onClose }: { pubkey: string; m: MediaMsg; onClose: () => void }) {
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
      <div className="viewer-hint">Tocca per chiudere</div>
    </div>
  )
}

function LocBody({ m }: { m: Extract<Msg, { kind: 'loc' }> }) {
  const expired = Date.now() > m.exp
  if (expired) return <span className="text muted">📍 Posizione condivisa (scaduta)</span>
  const until = new Date(m.exp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  const url = `https://www.openstreetmap.org/?mlat=${m.lat.toFixed(6)}&mlon=${m.lon.toFixed(6)}#map=18/${m.lat.toFixed(6)}/${m.lon.toFixed(6)}`
  return (
    <span className="text">
      📍 Posizione ±{Math.round(m.acc)} m · valida fino alle {until}
      <br />
      <a href={url} target="_blank" rel="noopener noreferrer">
        Apri nella mappa
      </a>
    </span>
  )
}
