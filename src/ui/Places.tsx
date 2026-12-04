import { useEffect, useRef, useState } from 'react'
import { useI18n } from '../i18n'
import { session } from '../lib/session'
import { CITIES, cityById } from '../lib/places'
import { MAX_ROOM_MSG } from '../lib/config'
import { Badge, Tags, useSession, useTick } from './common'
import { IconSend } from './icons'

const hhmm = (t: number) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
const day = (t: number) => new Date(t).toLocaleDateString([], { day: 'numeric', month: 'short' })
const isoDay = (t: number) => new Date(t - new Date(t).getTimezoneOffset() * 60_000).toISOString().slice(0, 10)

// ---------- Stanza del posto ----------

export function RoomView() {
  const st = useSession()
  const R = useI18n().t.room
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const endRef = useRef<HTMLDivElement>(null)
  useTick(30_000)
  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'nearest' })
  }, [st.room.length])
  const writers = new Set(st.room.map((m) => m.pubkey)).size

  const send = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!text.trim() || busy) return
    setBusy(true)
    if (await session.sendRoom(text)) setText('')
    setBusy(false)
  }

  return (
    <section className="room">
      <h2 className="section-title">
        {R.title} {writers > 0 && <span className="count">{R.people(writers)}</span>}
      </h2>
      <p className="muted small section-hint">{R.hint}</p>
      {st.spotAcc === null ? (
        <p className="note small">{R.noFix}</p>
      ) : (
        <>
          <div className="card room-log">
            {st.room.length === 0 && <p className="muted small room-empty">{R.empty}</p>}
            {st.room.map((m) => {
              const mine = m.pubkey === session.me
              return (
                <div key={m.id} className={`room-msg ${mine ? 'mine' : ''}`}>
                  {!mine && (
                    <span className="room-who">
                      <Badge pubkey={m.pubkey} size={18} /> {m.nick}
                      {!st.convs[m.pubkey] && (
                        <button
                          className="link small"
                          onClick={() => void session.requestChat(m.pubkey, '', { profile: { nick: m.nick, description: '', tags: [] }, ib: m.ib })}
                        >
                          {R.private}
                        </button>
                      )}
                    </span>
                  )}
                  <span className="room-text">{m.text}</span>
                  <span className="room-time">{hhmm(m.at)}</span>
                </div>
              )
            })}
            <div ref={endRef} />
          </div>
          <form className="room-compose" onSubmit={send}>
            <input value={text} maxLength={MAX_ROOM_MSG} placeholder={R.ph} onChange={(e) => setText(e.target.value)} />
            <button className="send" type="submit" disabled={!text.trim() || busy} aria-label={R.send}>
              <IconSend size={18} />
            </button>
          </form>
        </>
      )}
    </section>
  )
}

// ---------- Modalità viaggio ----------

export function TripsView() {
  const st = useSession()
  const { t } = useI18n()
  const T = t.trip
  const [open, setOpen] = useState(false)
  const [city, setCity] = useState(CITIES[0].id)
  const [from, setFrom] = useState(isoDay(Date.now() + 7 * 86400_000))
  const [to, setTo] = useState(isoDay(Date.now() + 10 * 86400_000))
  const [msg, setMsg] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const mine = st.trips.filter((x) => x.pubkey === session.me)
  const arriving = st.trips.filter((x) => x.pubkey !== session.me && !session.isBlockedKey(x.pubkey))

  const publish = async () => {
    setBusy(true)
    const a = new Date(`${from}T00:00`).getTime()
    const b = new Date(`${to}T23:59`).getTime()
    const err = await session.addTrip(city, a, b)
    setBusy(false)
    if (err) return setMsg(err)
    setMsg(null)
    setOpen(false)
  }

  return (
    <section className="trips">
      <h2 className="section-title">
        {T.title}
        {!open && (
          <button className="head-action" onClick={() => setOpen(true)}>
            {T.add}
          </button>
        )}
      </h2>
      <p className="muted small section-hint">{T.hint}</p>

      {open && (
        <div className="card trip-compose">
          <label className="field">
            <span>{T.city}</span>
            <select value={city} onChange={(e) => setCity(e.target.value)}>
              {CITIES.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
          <div className="trip-dates">
            <label className="field">
              <span>{T.from}</span>
              <input type="date" value={from} min={isoDay(Date.now())} onChange={(e) => setFrom(e.target.value)} />
            </label>
            <label className="field">
              <span>{T.to}</span>
              <input type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} />
            </label>
          </div>
          <p className="muted small">{T.privacy}</p>
          {msg && <p className="error">{msg}</p>}
          <div className="actions">
            <button className="ghost" onClick={() => setOpen(false)}>
              {t.common.cancel}
            </button>
            <button className="primary" disabled={busy} onClick={() => void publish()}>
              {T.publish}
            </button>
          </div>
        </div>
      )}

      {mine.length > 0 && <div className="field-label">{T.mine}</div>}
      {mine.map((x) => (
        <div key={x.id} className="card trip mine">
          <span className="grow">
            <b>{cityById(x.city)?.name}</b>
            <span className="muted small"> · {T.dates(day(x.from), day(x.to))}</span>
          </span>
          <button className="ghost small" onClick={() => session.deleteTrip(x.id)}>
            {T.remove}
          </button>
        </div>
      ))}

      <div className="field-label">{T.arriving}</div>
      {arriving.length === 0 ? (
        <p className="muted small spots-empty">{T.none}</p>
      ) : (
        arriving.map((x) => (
          <div key={x.id} className="card person trip">
            <div className="row">
              <Badge pubkey={x.pubkey} />
              <div className="grow">
                <div className="who">
                  {x.nick} <span className="muted small">· {T.dates(day(x.from), day(x.to))}</span>
                </div>
                {x.desc && <p className="desc">{x.desc}</p>}
                <Tags tags={x.tags} />
              </div>
            </div>
            {!st.convs[x.pubkey] && (
              <div className="actions">
                <button
                  className="pill-btn tinted"
                  onClick={() => void session.requestChat(x.pubkey, '', { profile: { nick: x.nick, description: x.desc, tags: x.tags }, ib: x.ib })}
                >
                  {T.write}
                </button>
              </div>
            )}
          </div>
        ))
      )}
    </section>
  )
}
