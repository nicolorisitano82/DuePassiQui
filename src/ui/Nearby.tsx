import { Fragment, useEffect, useState } from 'react'
import { TrustBadges } from './Trust'
import { RouletteCard, Spots } from './Fun'
import { GrowthRows, Plans } from './Growth'
import { RoomView, TripsView } from './Places'
import { useTrust } from '../lib/identity'
import { session, type Conv } from '../lib/session'
import { MAX_GROUP_MEMBERS, MAX_GROUP_NAME } from '../lib/config'
import { IconBack, IconBoard, IconCalendar, IconChat, IconChevron, IconDice, IconGroup, IconHome, IconPin, IconPlane, IconSparkle } from './icons'
import { HomeSheet } from './Safe'
import { AVAILABILITY, type AvailabilityKind, type Presence } from '../lib/protocol'
import { ReportSheet, ReportWarn } from './Report'
import { Board, ZoneGroups } from './Zone'
import { useI18n } from '../i18n'
import { Badge, BizBadge, ConvBadge, GroupBadge, Tags, ago, convPreview, lastMessage, memberNick, useSession, useTick, useWide } from './common'
import { AdBanner } from './site'
import { offerActive, offerUntil, type Biz } from '../lib/biz'
import { setFollow, useFollowed } from '../lib/follow'
import { useContacts } from '../lib/contacts'
import { useVault } from '../lib/vault'

const PAGE = 30
/** Sul telefono il banner 300×250 compare come card dopo le prime persone in lista. */
const AD_AFTER = 3

type ListProps = { openChat: (pk: string) => void; selected: string | null }

/** Tab "Vicini": persone disponibili in zona con cui non hai ancora una chat. */
export function PeersTab({ openChat }: Pick<ListProps, 'openChat'>) {
  const st = useSession()
  const { t } = useI18n()
  const L = t.peers
  const [filter, setFilter] = useState<AvailabilityKind | null>(null)
  // Una sezione di "Esplora" aperta al posto dell'elenco (null = elenco dei vicini).
  const [view, setView] = useState<ExploreView | null>(null)
  const [homeOpen, setHomeOpen] = useState(false)
  // Con tante persone: prime 30, poi "Mostra altre" (una lista infinita non si scorre comunque).
  const [limit, setLimit] = useState(PAGE)
  const wide = useWide()
  useTick(5000)
  const now = Date.now()
  const minVouches = useTrust().trust.minVouches
  const visible = Object.values(st.peers).filter((p) => !st.convs[p.pubkey])
  // Filtro Fiducia: solo chi ha abbastanza attestati di incontro.
  const all = visible.filter((p) => !minVouches || (st.reputation[p.pubkey]?.count ?? 0) >= minVouches)
  const hidden = visible.length - all.length
  // Filtro Fiducia attivo: servono gli attestati di tutti (chiesti a gruppi, non uno per uno).
  const visibleKeys = visible.map((p) => p.pubkey).join()
  useEffect(() => {
    if (minVouches) for (const pk of visibleKeys.split(',').filter(Boolean)) void session.lookupRep(pk)
  }, [minVouches, visibleKeys])
  // Filtro "Disponibile per": compaiono solo le attività che qualcuno in zona ha scelto.
  const kinds = AVAILABILITY.filter((k) => all.some((p) => p.av?.k === k && p.av.until > now))
  const active = filter && kinds.includes(filter) ? filter : null
  const peers = all
    .filter((p) => !active || (p.av?.k === active && p.av.until > now))
    // Prima chi è disponibile per qualcosa, poi il più recente.
    .sort((a, b) => Number((b.av?.until ?? 0) > now) - Number((a.av?.until ?? 0) > now) || b.at - a.at)

  return (
    <div className="page">
      {st.nickClash && st.nickSuffix && (
        <section className="card note">
          <p className="small">{L.nickClash(st.nickClash, session.myNick())}</p>
        </section>
      )}
      {st.geoError && (
        <section className="card highlight">
          <h2>{L.notVisible}</h2>
          <p className="muted small">
            {st.geoError} {L.notVisibleHint}
          </p>
          <div className="actions">
            <button className="primary" onClick={() => session.retryLocation()}>
              {L.retry}
            </button>
          </div>
        </section>
      )}
      {view ? (
        <>
          <button className="explore-back" onClick={() => setView(null)}>
            <IconBack size={20} /> {t.explore.back}
          </button>
          {view === 'room' && <RoomView />}
          {view === 'trips' && <TripsView />}
          {view === 'roulette' && <RouletteCard />}
          {view === 'plans' && <Plans />}
          {view === 'groups' && (
            <>
              <ZoneGroups openChat={openChat} />
              {!Object.values(st.zoneGroups).some((z) => z.exp > now) && <p className="muted small explore-empty">{t.explore.groupsNone}</p>}
            </>
          )}
          {view === 'spots' && <Spots />}
          {view === 'board' && <Board openChat={openChat} />}
        </>
      ) : (
        <>
      <Welcome />
      <Availability />
      <BizList openChat={openChat} />
      <section>
        <h2 className="section-title">
          {L.inZone} <span className="count">{peers.length}</span>
        </h2>
        {kinds.length > 0 && (
          <div className="av-filter" role="radiogroup" aria-label={t.avail.title}>
            <button role="radio" aria-checked={!active} className={`chip ${!active ? 'on' : ''}`} onClick={() => setFilter(null)}>
              {t.avail.all}
            </button>
            {kinds.map((k) => (
              <button key={k} role="radio" aria-checked={active === k} className={`chip ${active === k ? 'on' : ''}`} onClick={() => setFilter(k)}>
                {t.avail.kinds[k]}
              </button>
            ))}
          </div>
        )}
        {hidden > 0 && <p className="muted small trust-hidden">{t.trust.hidden(hidden)}</p>}
        {peers.length === 0 ? (
          <>
          <div className="empty">
            <div className="pulse" />
            <p>{Object.keys(st.peers).length > 0 ? L.allInChats : L.nobody(st.radius)}</p>
            <p className="muted small">{L.refresh}</p>
          </div>
          {!wide && <AdBanner className="ad-card card" />}
          </>
        ) : (
          <>
            {peers.slice(0, limit).map((p, i) => (
              <Fragment key={p.pubkey}>
                <PeerCard peer={p} onSent={() => openChat(p.pubkey)} />
                {!wide && i === Math.min(AD_AFTER, peers.length) - 1 && <AdBanner className="ad-card card" />}
              </Fragment>
            ))}
            {peers.length > limit && (
              <button className="pill-btn show-more" onClick={() => setLimit((l) => l + PAGE)}>
                {L.showMore(peers.length - limit)}
              </button>
            )}
          </>
        )}
      </section>
      <Explore onOpen={setView} onHome={() => setHomeOpen(true)} />
      {homeOpen && <HomeSheet onClose={() => setHomeOpen(false)} />}
        </>
      )}
    </div>
  )
}

/** Tab "Chat": richieste e inviti in arrivo, poi conversazioni e gruppi, il più recente in alto. */
export function ChatsTab({ openChat, selected }: ListProps) {
  const st = useSession()
  const { t } = useI18n()
  const L = t.chats
  const G = t.groups
  const [creating, setCreating] = useState(false)
  useTick(5000)
  const convs = Object.values(st.convs).sort((a, b) => b.updatedAt - a.updatedAt)
  const incoming = convs.filter((c) => c.status === 'incoming')
  const others = convs.filter((c) => c.status !== 'incoming')

  return (
    <div className="page">
      {st.mode !== 'shop' && <GrowthRows openChat={openChat} />}
      {incoming.length > 0 && (
        <section>
          <h2 className="section-title">
            {L.requests} <span className="count">{incoming.length}</span>
          </h2>
          {incoming.map((c) =>
            c.group ? (
              <GroupInvite key={c.pubkey} conv={c} openChat={openChat} />
            ) : c.secret ? (
              <div key={c.pubkey} className="card person highlight secret-card">
                <div className="row">
                  <ConvBadge conv={c} />
                  <div className="grow">
                    <div className="who">{c.profile.nick}</div>
                    <p className="desc">{t.secret.request}</p>
                    <p className="muted small">{t.secret.how}</p>
                  </div>
                </div>
                <div className="actions">
                  <button className="ghost" onClick={() => session.decline(c.pubkey)}>
                    {t.secret.decline}
                  </button>
                  <button
                    className="primary"
                    onClick={() => {
                      // Si entra subito: la conferma all'altra persona parte intanto.
                      void session.accept(c.pubkey)
                      openChat(c.pubkey)
                    }}
                  >
                    {t.secret.accept}
                  </button>
                </div>
              </div>
            ) : (
              <div key={c.pubkey} className="card person highlight">
                <div className="row">
                  <Badge pubkey={c.pubkey} />
                  <div className="grow">
                    <div className="who">{c.profile.nick}</div>
                    <p className="desc">{c.profile.description}</p>
                    <Tags tags={c.profile.tags} />
                    <TrustBadges pubkey={c.pubkey} profile={c.profile} />
                    <ReportWarn pubkey={c.pubkey} />
                    {c.messages[0]?.kind === 'text' && <p className="quote">“{c.messages[0].text}”</p>}
                  </div>
                </div>
                <div className="actions">
                  <button className="ghost" onClick={() => session.decline(c.pubkey)}>
                    {L.decline}
                  </button>
                  <button
                    className="primary"
                    onClick={() => {
                      // Si entra subito: la conferma all'altra persona parte intanto.
                      void session.accept(c.pubkey)
                      openChat(c.pubkey)
                    }}
                  >
                    {L.accept}
                  </button>
                </div>
              </div>
            ),
          )}
        </section>
      )}

      <section>
        <h2 className="section-title">
          {L.chats} <span className="count">{L.active(others.filter((c) => c.status === 'active').length)}</span>
          {st.mode !== 'shop' && (
            <button className="head-action" onClick={() => setCreating(true)}>
              <IconGroup size={16} /> {G.newGroup}
            </button>
          )}
        </h2>
        {others.length === 0 ? (
          <div className="empty">
            <p>{L.none}</p>
            <p className="muted small">{L.noneHint}</p>
          </div>
        ) : (
          others.map((c) => {
            const last = lastMessage(c)
            const showLast = c.status === 'active' && last && last.from !== 'system'
            const status = c.group
              ? c.status === 'active'
                ? `${G.status.active} · ${G.members(c.group.members.length)}`
                : G.status[c.status]
              : L.status[c.status]
            return (
              <button
                key={c.pubkey}
                className={`card person clickable ${selected === c.pubkey ? 'selected' : ''}`}
                onClick={() => openChat(c.pubkey)}
              >
                <div className="row">
                  <ConvBadge conv={c} />
                  <div className="grow">
                    <div className="who">
                      <span className="name">{c.profile.nick}</span>
                      {c.unread > 0 && <span className="unread">{c.unread}</span>}
                      <span className="muted small push">{ago(c.updatedAt)}</span>
                    </div>
                    <div className={`small preview ${c.unread ? '' : 'muted'}`}>
                      {showLast ? convPreview(c, last) : status}
                    </div>
                  </div>
                </div>
              </button>
            )
          })
        )}
      </section>

      {st.mode !== 'shop' && <ContactList openChat={openChat} />}

      {creating && (
        <NewGroup
          onClose={() => setCreating(false)}
          onCreated={(gid) => {
            setCreating(false)
            openChat(gid)
          }}
        />
      )}
    </div>
  )
}

/** Contatti salvati: si può scrivere anche a chi non è più in zona. */
function ContactList({ openChat }: { openChat: (pk: string) => void }) {
  const { t } = useI18n()
  const K = t.contacts
  const contacts = useContacts()
  const vault = useVault()
  const list = Object.entries(contacts).sort((a, b) => a[1].n.localeCompare(b[1].n))
  if (!list.length) return null
  return (
    <section className="contacts">
      <h2 className="section-title">
        {K.title} <span className="count">{list.length}</span>
      </h2>
      <p className="muted small biz-hint">{vault.on ? K.hint : K.needVault}</p>
      {list.map(([pk, c]) => (
        <div key={pk} className="card person contact-row">
          <div className="row">
            <Badge pubkey={pk} />
            <div className="grow who">{c.n}</div>
            <button className="pill-btn" disabled={!vault.on} onClick={() => session.openContact(pk) && openChat(pk)}>
              {K.write}
            </button>
          </div>
        </div>
      ))}
    </section>
  )
}

/** Invito a un gruppo: chi invita, chi c'è già dentro, il messaggio. */
function GroupInvite({ conv, openChat }: { conv: Conv; openChat: (pk: string) => void }) {
  const { t } = useI18n()
  const G = t.groups
  const g = conv.group!
  const by = memberNick(conv, g.invitedBy)
  const first = conv.messages[0]
  return (
    <div className="card person highlight">
      <div className="row">
        <GroupBadge conv={conv} />
        <div className="grow">
          <div className="who">{conv.profile.nick}</div>
          <p className="desc">{G.invitesYou(by)}</p>
          <p className="muted small">{G.inside(g.members.map((m) => m.n).join(', '))}</p>
          {first?.kind === 'text' && first.from === 'them' && <p className="quote">“{first.text}”</p>}
        </div>
      </div>
      <div className="actions">
        <button className="ghost" onClick={() => session.declineGroup(conv.pubkey)}>
          {t.chats.decline}
        </button>
        <button
          className="primary"
          onClick={() => {
            void session.acceptGroup(conv.pubkey)
            openChat(conv.pubkey)
          }}
        >
          {G.join}
        </button>
      </div>
    </div>
  )
}

/** Creazione di un gruppo: nome, persone da invitare (in zona o in chat), messaggio. */
function NewGroup({ onClose, onCreated }: { onClose: () => void; onCreated: (gid: string) => void }) {
  useSession()
  const { t } = useI18n()
  const G = t.groups
  const [name, setName] = useState('')
  const [text, setText] = useState('')
  const [picked, setPicked] = useState<string[]>([])
  const [open, setOpen] = useState(false)
  const candidates = session.groupCandidates()
  const max = MAX_GROUP_MEMBERS - 1
  const toggle = (pk: string) =>
    setPicked((p) => (p.includes(pk) ? p.filter((x) => x !== pk) : p.length < max ? [...p, pk] : p))
  // Un gruppo aperto può partire anche senza inviti: entrerà chi è in zona.
  const ok = name.trim().length > 0 && (picked.length > 0 || open)

  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet group-sheet" onClick={(e) => e.stopPropagation()} role="dialog" aria-label={G.newGroup}>
        <div className="sheet-title">{G.newGroup}</div>
        <label className="field">
          <span>{G.name}</span>
          <input autoFocus value={name} maxLength={MAX_GROUP_NAME} placeholder={G.namePh} onChange={(e) => setName(e.target.value)} />
        </label>
        <label className="toggle">
          <input type="checkbox" checked={open} onChange={(e) => setOpen(e.target.checked)} />
          <span>
            <b>{t.zone.openToggle}</b>
            <span className="muted small">{t.zone.openHint}</span>
          </span>
        </label>
        <div className="field-label">{G.pick(max)}</div>
        {candidates.length === 0 ? (
          <p className="muted small">{G.noCandidates}</p>
        ) : (
          <div className="pick-list">
            {candidates.map((m) => (
              <button
                key={m.pk}
                type="button"
                className={`pick ${picked.includes(m.pk) ? 'on' : ''}`}
                aria-pressed={picked.includes(m.pk)}
                onClick={() => toggle(m.pk)}
              >
                <Badge pubkey={m.pk} size={30} />
                <span className="grow">{m.n}</span>
                <span className="pick-check" aria-hidden />
              </button>
            ))}
          </div>
        )}
        <input value={text} maxLength={300} placeholder={G.firstMsgPh} onChange={(e) => setText(e.target.value)} />
        <p className="muted small">{G.how}</p>
        <div className="actions">
          <button className="ghost" onClick={onClose}>
            {t.common.cancel}
          </button>
          <button
            className="primary"
            disabled={!ok}
            onClick={() => {
              const gid = session.createGroup(name, picked, text, open)
              if (gid) onCreated(gid)
            }}
          >
            {G.create}
          </button>
        </div>
      </div>
    </div>
  )
}

function PeerCard({ peer, onSent }: { peer: Presence; onSent: () => void }) {
  const { t } = useI18n()
  const L = t.peers
  const [open, setOpen] = useState(false)
  const [text, setText] = useState('')
  const [reporting, setReporting] = useState(false)
  const av = peer.av && peer.av.until > Date.now() ? peer.av : null
  return (
    <div className="card person">
      {reporting && <ReportSheet pubkey={peer.pubkey} onClose={() => setReporting(false)} />}
      <div className="row">
        <Badge pubkey={peer.pubkey} />
        <div className="grow">
          <div className="who">
            {peer.nick} <span className="muted small">· {ago(peer.at)}</span>
          </div>
          {av && (
            <p className="av-tag">
              {t.avail.kinds[av.k]} <span>· {t.avail.left(Math.max(1, Math.round((av.until - Date.now()) / 60_000)))}</span>
            </p>
          )}
          <p className="desc">{peer.description}</p>
          <Tags tags={peer.tags} />
          <TrustBadges pubkey={peer.pubkey} profile={peer} />
          <ReportWarn pubkey={peer.pubkey} />
        </div>
      </div>
      {open ? (
        <div className="compose-req">
          <input
            autoFocus
            value={text}
            maxLength={300}
            placeholder={L.firstMsgPh}
            onChange={(e) => setText(e.target.value)}
          />
          <div className="actions">
            <button className="ghost" onClick={() => setOpen(false)}>
              {t.common.cancel}
            </button>
            <button
              className="primary"
              onClick={async () => {
                await session.requestChat(peer.pubkey, text)
                onSent()
              }}
            >
              {L.sendRequest}
            </button>
          </div>
        </div>
      ) : (
        <div className="actions">
          <button className="ghost small" onClick={() => session.block(peer.pubkey)}>
            {L.hide}
          </button>
          <button className="ghost small" onClick={() => setReporting(true)}>
            {t.report.short}
          </button>
          <button className="primary" onClick={() => setOpen(true)}>
            {L.talk}
          </button>
        </div>
      )}
    </div>
  )
}

/** Attività in zona (bot dell'SDK): si scrive con un tocco, rispondono da sole. */
function BizList({ openChat }: { openChat: (pk: string) => void }) {
  const st = useSession()
  const { t } = useI18n()
  const B = t.biz
  const followed = useFollowed()
  useTick(30000)
  // Prima le attività che segui, poi quelle con un'offerta in corso, poi in ordine di nome.
  const rank = (b: Biz) => (followed[b.pubkey] ? 0 : 2) + (offerActive(b) ? 0 : 1)
  const list = Object.values(st.biz).sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name))
  if (!list.length) return null
  return (
    <section>
      <h2 className="section-title">
        {B.inZone} <span className="count">{list.length}</span>
      </h2>
      <p className="muted small biz-hint">{B.hint}</p>
      {list.map((b) => (
        <div key={b.pubkey} className="card person biz">
          <div className="row">
            <BizBadge kind={b.kind} />
            <div className="grow">
              <div className="who">{b.name}</div>
              <p className="biz-meta">
                {B.kinds[b.kind]}
                {b.address ? ` · ${b.address}` : ''}
                {b.hours ? ` · ${b.hours}` : ''}
              </p>
              {offerActive(b) && (
                <p className="biz-offer">
                  🔥 <b>{b.offer.text}</b> <span className="muted">· {B.until(offerUntil(b.offer.until))}</span>
                </p>
              )}
              <p className="desc">{b.description}</p>
              <Tags tags={b.tags} />
            </div>
          </div>
          <div className="actions">
            <button className="ghost small" onClick={() => session.block(b.pubkey)}>
              {t.peers.hide}
            </button>
            <button
              className={`ghost small ${followed[b.pubkey] ? 'on' : ''}`}
              aria-pressed={!!followed[b.pubkey]}
              onClick={() => setFollow(b.pubkey, followed[b.pubkey] ? null : { n: b.name, k: b.kind, ...(offerActive(b) ? { offer: b.offer } : {}) })}
            >
              {followed[b.pubkey] ? `★ ${B.following}` : `☆ ${B.follow}`}
            </button>
            <button
              className="primary"
              onClick={async () => {
                await session.contactBiz(b.pubkey)
                openChat(b.pubkey)
              }}
            >
              {B.write}
            </button>
          </div>
        </div>
      ))}
    </section>
  )
}

const AV_HOURS = [1, 2, 4]

/** "Disponibile per": scelta rapida in cima alla lista dei vicini. */
function Availability() {
  const st = useSession()
  const { t } = useI18n()
  const A = t.avail
  const [open, setOpen] = useState(false)
  const [hours, setHours] = useState(1)
  const av = st.available && st.available.until > Date.now() ? st.available : null
  if (av && !open) {
    return (
      <section className="card action-row on">
        <span className="action-icon sparkle" aria-hidden>
          <IconSparkle size={20} />
        </span>
        <button className="action-text" onClick={() => setOpen(true)} aria-label={t.common.edit}>
          <b>{A.kinds[av.k]}</b>
          <span>{A.left(Math.max(1, Math.round((av.until - Date.now()) / 60_000)))}</span>
        </button>
        <button className="pill-btn" onClick={() => session.setAvailable(null)}>
          {A.stop}
        </button>
      </section>
    )
  }
  if (!open) {
    return (
      <button className="card action-row clickable" onClick={() => setOpen(true)}>
        <span className="action-icon sparkle" aria-hidden>
          <IconSparkle size={20} />
        </span>
        <span className="action-text">
          <b>{A.title}</b>
          <span>{A.choose}</span>
        </span>
        <IconChevron size={18} className="action-chevron" />
      </button>
    )
  }
  return (
    <section className="card av-card">
      <div className="field-label">{A.choose}</div>
      <div className="av-kinds">
        {AVAILABILITY.map((k) => (
          <button
            key={k}
            className={`chip ${av?.k === k ? 'on' : ''}`}
            onClick={() => (session.setAvailable(k, hours), setOpen(false))}
          >
            {A.kinds[k]}
          </button>
        ))}
      </div>
      <div className="timer-row" role="radiogroup" aria-label={A.title}>
        {AV_HOURS.map((h) => (
          <button key={h} role="radio" aria-checked={hours === h} className={`chip ${hours === h ? 'on' : ''}`} onClick={() => setHours(h)}>
            {A.hours(h)}
          </button>
        ))}
      </div>
      <p className="muted small">{A.hint}</p>
      <div className="actions">
        {av && (
          <button className="ghost" onClick={() => (session.setAvailable(null), setOpen(false))}>
            {A.stop}
          </button>
        )}
        <button className="ghost" onClick={() => setOpen(false)}>
          {t.common.cancel}
        </button>
      </div>
    </section>
  )
}

type ExploreView = 'room' | 'roulette' | 'plans' | 'trips' | 'groups' | 'spots' | 'board'
type ExploreTile = ExploreView | 'home'

/**
 * "Esplora": gli altri modi per incontrarsi, raccolti in riquadri compatti con il loro conteggio.
 * Ognuno si apre al posto dell'elenco dei vicini, così la colonna resta ordinata.
 */
function Explore({ onOpen, onHome }: { onOpen: (v: ExploreView) => void; onHome: () => void }) {
  const st = useSession()
  const { t } = useI18n()
  const E = t.explore
  const now = Date.now()
  if (st.status !== 'online') return null
  const plans = new Set(st.plans.filter((p) => p.exp > now).map((p) => `${p.k}:${Math.round(p.at / 1_800_000)}`)).size
  const groups = Object.values(st.zoneGroups).filter((z) => z.exp > now).length
  const spots = st.spots.filter((x) => x.exp > now).length
  const board = st.board.filter((p) => p.exp > now).length
  const seeking = st.roulette && st.roulette.until > now
  const roomN = st.room.length
  const arriving = st.trips.filter((x) => x.pubkey !== session.me && x.to > now).length
  const homeOn = session.mySafeDate()?.safe.mode === 'home'
  const tiles: { id: ExploreTile; icon: React.ReactNode; tone: string; title: string; sub: string; n?: number; on?: boolean }[] = [
    { id: 'home', icon: <IconHome size={20} />, tone: 'home', title: t.home.tile, sub: homeOn ? t.home.tileOn : t.home.tileSub, on: homeOn },
    { id: 'room', icon: <IconChat size={20} />, tone: 'room', title: t.room.tile, sub: roomN ? t.room.tileN(roomN) : t.room.tileSub, n: roomN },
    { id: 'roulette', icon: <IconDice size={20} />, tone: 'dice', title: E.roulette, sub: seeking ? E.rouletteOn : E.rouletteSub, on: !!seeking },
    { id: 'plans', icon: <IconCalendar size={20} />, tone: 'plans', title: E.plans, sub: plans ? E.plansN(plans) : E.plansSub, n: plans },
    { id: 'trips', icon: <IconPlane size={20} />, tone: 'trips', title: t.trip.tile, sub: arriving ? t.trip.tileN(arriving) : t.trip.tileSub, n: arriving },
    { id: 'groups', icon: <IconGroup size={20} />, tone: 'groups', title: E.groups, sub: groups ? E.groupsN(groups) : E.groupsSub, n: groups },
    { id: 'spots', icon: <IconPin size={20} />, tone: 'spots', title: E.spots, sub: spots ? E.spotsN(spots) : E.spotsSub, n: spots },
    { id: 'board', icon: <IconBoard size={20} />, tone: 'board', title: E.board, sub: board ? E.boardN(board) : E.boardSub, n: board },
  ]
  return (
    <section>
      <h2 className="section-title">{E.title}</h2>
      <div className="explore-grid">
        {tiles.map((x) => (
          <button key={x.id} className={`explore-tile ${x.on ? 'on' : ''}`} onClick={() => (x.id === 'home' ? onHome() : onOpen(x.id))}>
            <span className={`action-icon ${x.tone}`} aria-hidden>
              {x.icon}
            </span>
            <b>{x.title}</b>
            <span>{x.sub}</span>
            {!!x.n && <span className="explore-n">{x.n}</span>}
          </button>
        ))}
      </div>
    </section>
  )
}

/** Primo accesso: tre righe per orientarsi, poi sparisce. */
function Welcome() {
  const W = useI18n().t.welcome
  const [show, setShow] = useState(() => {
    try {
      return !localStorage.getItem('duepassiqui.welcomed')
    } catch {
      return false
    }
  })
  if (!show) return null
  return (
    <section className="card welcome">
      <h2>{W.title}</h2>
      <ol>
        {W.steps.map((s) => (
          <li key={s}>{s}</li>
        ))}
      </ol>
      <div className="actions">
        <button
          className="pill-btn tinted"
          onClick={() => {
            try {
              localStorage.setItem('duepassiqui.welcomed', '1')
            } catch {
              /* ignora */
            }
            setShow(false)
          }}
        >
          {W.ok}
        </button>
      </div>
    </section>
  )
}
