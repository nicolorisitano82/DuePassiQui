import { createPortal } from 'react-dom'
import { useMemo, useState } from 'react'
import { useI18n } from '../i18n'
import { session, type Plan } from '../lib/session'
import { AVAILABILITY, type AvailabilityKind } from '../lib/protocol'
import { MAX_EVENT_MEMBERS, MAX_GROUP_NAME, MAX_PLANS_PER_DAY } from '../lib/config'
import { useSession, useTick } from './common'
import { IconChevron, IconGroup, IconPerson } from './icons'
import { Qr } from './Qr'

const hhmm = (t: number) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })

/** Condividi o copia un link, con un testo già pronto. */
export function ShareRow({ url, text }: { url: string; text: string }) {
  const { t } = useI18n()
  const [copied, setCopied] = useState(false)
  return (
    <div className="actions share-row">
      <button className="pill-btn" onClick={() => void navigator.clipboard?.writeText(`${text} ${url}`).then(() => setCopied(true)).catch(() => {})}>
        {copied ? t.safe.copied : t.safe.copy}
      </button>
      {'share' in navigator && (
        <button className="pill-btn tinted" onClick={() => void navigator.share({ text, url }).catch(() => {})}>
          {t.safe.share}
        </button>
      )}
    </div>
  )
}

export function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  const { t } = useI18n()
  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet group-sheet" onClick={(e) => e.stopPropagation()} role="dialog" aria-label={title}>
        <div className="sheet-title">{title}</div>
        {children}
        <button className="ghost" onClick={onClose}>
          {t.call.close}
        </button>
      </div>
    </div>
  )
}

// ---------- Invito personale ----------

export function InviteSheet({ onClose }: { onClose: () => void }) {
  const I = useI18n().t.invite
  const url = session.inviteLink()
  return (
    <Sheet title={I.title} onClose={onClose}>
      {url ? (
        <>
          <p className="muted small">{I.hint}</p>
          <div className="qr-box">
            <Qr text={url} size={300} />
          </div>
          <ShareRow url={url} text={I.shareText} />
          <p className="muted small">{I.temporary}</p>
        </>
      ) : (
        <p className="note small">{I.notActive}</p>
      )}
    </Sheet>
  )
}

// ---------- Eventi con QR ----------

export function NewEventSheet({ onClose, onCreated }: { onClose: () => void; onCreated: (gid: string) => void }) {
  const E = useI18n().t.event
  const [name, setName] = useState('')
  const [hours, setHours] = useState(4)
  return (
    <Sheet title={E.title} onClose={onClose}>
      <label className="field">
        <span>{E.name}</span>
        <input value={name} maxLength={MAX_GROUP_NAME} placeholder={E.namePh} onChange={(e) => setName(e.target.value)} autoFocus />
      </label>
      <div className="field-label">{E.lasts}</div>
      <div className="timer-row">
        {[2, 4, 8, 24].map((h) => (
          <button key={h} className={`chip ${hours === h ? 'on' : ''}`} onClick={() => setHours(h)}>
            {E.hours(h)}
          </button>
        ))}
      </div>
      <p className="muted small">{E.how(MAX_EVENT_MEMBERS)}</p>
      <button
        className="primary"
        disabled={!name.trim()}
        onClick={() => {
          const gid = session.createEvent(name.trim(), hours)
          if (gid) onCreated(gid)
        }}
      >
        {E.create}
      </button>
    </Sheet>
  )
}

export function EventQrSheet({ gid, onClose }: { gid: string; onClose: () => void }) {
  const st = useSession()
  const E = useI18n().t.event
  const url = session.eventLink(gid)
  const name = st.convs[gid]?.profile.nick ?? ''
  const ev = st.convs[gid]?.group?.event
  const end = ev && ev > Date.now() ? new Date(ev).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : ''
  if (!url) return null
  return (
    <Sheet title={E.qr} onClose={onClose}>
      <p className="muted small">{E.scan}</p>
      <div className="qr-box">
        <Qr text={url} size={300} />
      </div>
      <ShareRow url={url} text={E.poster(name)} />
      <button className="pill-btn print-btn" onClick={() => window.print()}>
        {E.print}
      </button>
      {/* Locandina A4: visibile solo in stampa, fuori dal pannello (che la sposterebbe e taglierebbe) */}
      {createPortal(
        <div className="poster" aria-hidden>
          <div className="poster-top">
            <div className="poster-brand">
              <img src="./icon.svg" alt="" width="44" height="44" />
              DuePassiQui
            </div>
            <div className="poster-kicker">{E.posterKicker}</div>
            <h1>{name}</h1>
            {end && <div className="poster-time">{E.posterUntil(end)}</div>}
          </div>
          <div className="poster-qr">
            <div className="poster-scan">{E.posterScan}</div>
            <Qr text={url} size={560} />
          </div>
          <ol className="poster-steps">
            {E.posterSteps.map((s, i) => (
              <li key={i}>
                <b>{i + 1}</b>
                <span>{s}</span>
              </li>
            ))}
          </ol>
          <p className="poster-foot">{E.posterFoot}</p>
        </div>,
        document.body,
      )}
    </Sheet>
  )
}

/** Righe d'azione nella lista delle chat: invito e nuovo evento. */
export function GrowthRows({ openChat }: { openChat: (key: string) => void }) {
  const st = useSession()
  const { t } = useI18n()
  const [sheet, setSheet] = useState<'invite' | 'event' | null>(null)
  const [qrFor, setQrFor] = useState<string | null>(null)
  if (st.status === 'idle' || st.status === 'error') return null
  return (
    <>
      <button className="card action-row clickable" onClick={() => setSheet('invite')}>
        <span className="action-icon invite" aria-hidden>
          <IconPerson size={20} />
        </span>
        <span className="action-text">
          <b>{t.invite.row}</b>
          <span>{t.invite.rowSub}</span>
        </span>
        <IconChevron size={18} className="action-chevron" />
      </button>
      <button className="card action-row clickable" onClick={() => setSheet('event')}>
        <span className="action-icon event" aria-hidden>
          <IconGroup size={20} />
        </span>
        <span className="action-text">
          <b>{t.event.row}</b>
          <span>{t.event.rowSub}</span>
        </span>
        <IconChevron size={18} className="action-chevron" />
      </button>
      {sheet === 'invite' && <InviteSheet onClose={() => setSheet(null)} />}
      {sheet === 'event' && (
        <NewEventSheet
          onClose={() => setSheet(null)}
          onCreated={(gid) => {
            setSheet(null)
            setQrFor(gid)
            openChat(gid)
          }}
        />
      )}
      {qrFor && <EventQrSheet gid={qrFor} onClose={() => setQrFor(null)} />}
    </>
  )
}

// ---------- Ci sarò ----------

type Slot = { key: string; k: AvailabilityKind; at: number; place: string; plans: Plan[] }

export function Plans() {
  const st = useSession()
  const { t } = useI18n()
  const P = t.plans
  const A = t.avail
  const [open, setOpen] = useState(false)
  const [k, setK] = useState<AvailabilityKind>('drink')
  const [day, setDay] = useState<'today' | 'tomorrow'>('today')
  const [time, setTime] = useState('21:00')
  const [place, setPlace] = useState('')
  const [busy, setBusy] = useState(false)
  useTick(60_000)

  // Stessa attività, stessa mezz'ora: un'unica riga con il numero di persone.
  const slots = useMemo<Slot[]>(() => {
    const m = new Map<string, Slot>()
    for (const p of st.plans) {
      if (p.exp < Date.now()) continue
      const key = `${p.k}:${Math.round(p.at / 1_800_000)}`
      const s = m.get(key) ?? { key, k: p.k, at: p.at, place: p.place, plans: [] }
      if (!s.place && p.place) s.place = p.place
      // Una persona conta una volta per fascia, anche se ha annunciato due volte.
      if (!s.plans.some((x) => x.pubkey === p.pubkey)) s.plans.push(p)
      m.set(key, s)
    }
    return [...m.values()].sort((a, b) => a.at - b.at)
  }, [st.plans])

  const dayLabel = (at: number) => (new Date(at).toDateString() === new Date().toDateString() ? P.today : P.tomorrow)

  const publish = async (kk: AvailabilityKind, at: number, pl: string) => {
    setBusy(true)
    await session.addPlan(kk, at, pl)
    setBusy(false)
    setOpen(false)
  }

  const chosenAt = () => {
    const [h, mm] = time.split(':').map(Number)
    const d = new Date()
    if (day === 'tomorrow') d.setDate(d.getDate() + 1)
    d.setHours(h || 0, mm || 0, 0, 0)
    return d.getTime()
  }

  if (st.status !== 'online') return null
  const left = MAX_PLANS_PER_DAY - session.plansToday()

  return (
    <section className="plans">
      <h2 className="section-title">
        {P.title} <span className="count">{slots.length}</span>
        {!open && left > 0 && (
          <button className="head-action" onClick={() => setOpen(true)}>
            {P.add}
          </button>
        )}
      </h2>
      <p className="muted small section-hint">{P.hint}</p>

      {open && (
        <div className="card plan-compose">
          <div className="av-kinds">
            {AVAILABILITY.map((x) => (
              <button key={x} className={`chip ${k === x ? 'on' : ''}`} onClick={() => setK(x)}>
                {A.kinds[x]}
              </button>
            ))}
          </div>
          <div className="field-label">{P.when}</div>
          <div className="plan-when">
            <div className="timer-row">
              <button className={`chip ${day === 'today' ? 'on' : ''}`} onClick={() => setDay('today')}>
                {P.today}
              </button>
              <button className={`chip ${day === 'tomorrow' ? 'on' : ''}`} onClick={() => setDay('tomorrow')}>
                {P.tomorrow}
              </button>
            </div>
            <input type="time" value={time} onChange={(e) => setTime(e.target.value)} />
          </div>
          <label className="field">
            <span>{P.place}</span>
            <input value={place} maxLength={60} placeholder={P.placePh} onChange={(e) => setPlace(e.target.value)} />
          </label>
          <p className="muted small">{P.limit(MAX_PLANS_PER_DAY)}</p>
          <div className="actions">
            <button className="ghost" onClick={() => setOpen(false)}>
              {t.common.cancel}
            </button>
            <button className="primary" disabled={busy} onClick={() => void publish(k, chosenAt(), place)}>
              {P.publish}
            </button>
          </div>
        </div>
      )}

      {slots.length === 0 ? (
        !open && <p className="muted small spots-empty">{P.none}</p>
      ) : (
        slots.map((s) => {
          const mine = s.plans.find((p) => p.pubkey === session.me)
          const others = s.plans.filter((p) => p.pubkey !== session.me)
          return (
            <div key={s.key} className="card plan">
              <div className="plan-head">
                <span className="plan-time">{hhmm(s.at)}</span>
                <span className="grow">
                  <b>{A.kinds[s.k]}</b>
                  <span className="muted small">
                    {' '}
                    · {dayLabel(s.at)}
                    {s.place && ` · ${s.place}`}
                  </span>
                </span>
                <span className="plan-count">{P.people(s.plans.length)}</span>
              </div>
              <p className="plan-who muted small">
                {others.map((p) => p.nick).join(', ')}
                {mine && `${others.length ? ', ' : ''}${P.you}`}
              </p>
              <div className="actions">
                {mine ? (
                  <button className="ghost small" onClick={() => session.deletePlan(mine.id)}>
                    {P.remove}
                  </button>
                ) : (
                  left > 0 && (
                    <button className="pill-btn tinted" disabled={busy} onClick={() => void publish(s.k, s.at, s.place)}>
                      {P.meToo}
                    </button>
                  )
                )}
                {others.length === 1 && !st.convs[others[0].pubkey] && (
                  <button
                    className="pill-btn"
                    onClick={() => void session.requestChat(others[0].pubkey, '', { profile: { nick: others[0].nick, description: '', tags: [] }, ib: others[0].ib })}
                  >
                    {P.write}
                  </button>
                )}
              </div>
            </div>
          )
        })
      )}
    </section>
  )
}
