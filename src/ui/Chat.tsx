import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { VIEW_TIMERS } from '../lib/config'
import { DISAPPEAR_OPTIONS, MAX_MEET_PLACE, REACTIONS, type Reaction, type ViewTimer } from '../lib/protocol'
import type { Tab } from '../App'
import { session, type Conv, type Delivery, type Msg } from '../lib/session'
import { useI18n } from '../i18n'
import { downloadGif, type Gif } from '../lib/gifs'
import { GifPicker } from './GifPicker'
import { ReportSheet, ReportWarn } from './Report'
import { VoiceBody, VoiceButton } from './Voice'
import { NearBar, VerifySheet } from './Near'
import { BeaconBanner, BeaconScreen, RouletteBar } from './Fun'
import { SafeGuardBanner, SafeSheet } from './Safe'
import { EventQrSheet } from './Growth'
import { DiscoBar, DiscoSheet, LightSheet } from './Party'
import { useGroupCall } from './GroupCallScreen'
import { WaitScene } from '../three/WaitScene'
import { useSite } from './site'
import {
  IconAlert, IconBack, IconCamera, IconCheck, IconClock, IconDoubleCheck, IconFlame, IconGroup, IconLock, IconMore, IconPhone, IconPin, IconClip, IconSend, IconVideo,
} from './icons'
import { Badge, ConvBadge, useIsOnline, Tags, convPreview, lastMessage, memberNick, pendingElsewhere, useSession, useTick } from './common'
import { MAX_GROUP_MEMBERS } from '../lib/config'
import { setFollow, useFollowed } from '../lib/follow'
import { offerActive, offerUntil } from '../lib/biz'
import { useContacts } from '../lib/contacts'
import { useVault } from '../lib/vault'
import { FileBody, canPickFolder } from './FileXfer'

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
  const [gifOpen, setGifOpen] = useState(false)
  const [membersOpen, setMembersOpen] = useState(false)
  const [attach, setAttach] = useState<null | 'menu' | 'meet'>(null)
  const [reporting, setReporting] = useState(false)
  const [reacting, setReacting] = useState<string | null>(null)
  const [disOpen, setDisOpen] = useState(false)
  const [replyTo, setReplyTo] = useState<string | null>(null)
  const [editing, setEditing] = useState<string | null>(null)
  const [verifying, setVerifying] = useState(false)
  const [beacon, setBeacon] = useState(false)
  const [safeOpen, setSafeOpen] = useState(false)
  const [eventQr, setEventQr] = useState(false)
  const [party, setParty] = useState<'disco' | 'wave' | null>(null)
  const [codeOpen, setCodeOpen] = useState(false)
  const shielded = useShield(!!conv?.secret)
  const { config } = useSite()
  const gcall = useGroupCall()
  useSyncExternalStore(session.groupCalls.subscribe, session.groupCalls.getRev)
  const endRef = useRef<HTMLDivElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const anyRef = useRef<HTMLInputElement>(null)
  const dirRef = useRef<HTMLInputElement>(null)
  useTick(15000)
  const followed = useFollowed()
  const contacts = useContacts()
  const vault = useVault()
  const online = useIsOnline(conv)

  useEffect(() => {
    if (conv?.unread) session.markRead(pubkey)
    endRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [conv?.messages.length, conv?.unread, pubkey])

  useEffect(() => {
    if (!conv) back()
  }, [conv, back])

  if (!conv) return null
  const active = conv.status === 'active'
  const group = conv.group
  const secret = conv.secret
  const biz = conv.biz
  const contact = conv.contact
  const K = t.contacts
  // Chat con un'attività, o io sono l'attività (modalità negozio): niente funzioni da persona a persona.
  const shopMode = st.mode === 'shop'
  const plain = !group && !secret && !biz && !contact && !shopMode
  // File e cartelle di qualsiasi dimensione: con una persona (anche un contatto lontano).
  const filesOk = plain || !!contact
  const live = st.biz[pubkey]
  const offer = live && offerActive(live) ? live.offer : undefined
  const S = t.secret
  /** La persona dietro la conversazione (nelle chat segrete non è la chiave della conversazione). */
  const person = secret?.peer ?? pubkey
  const G = t.groups
  // Chiamata di gruppo: in corso qui (barra "Entra"), oppure sono già in un'altra chiamata.
  const running = group && active ? session.groupCalls.running(pubkey) : null
  const myCallHere = gcall?.gid === pubkey && (gcall.phase === 'joined' || gcall.phase === 'joining')
  const inOtherCall = (!!gcall && !myCallHere && gcall.phase !== 'ringing') || session.calls.busy
  const viewingMsg = viewing
    ? (conv.messages.find((m) => m.id === viewing && m.kind === 'media') as MediaMsg | undefined)
    : undefined

  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    if (!text.trim()) return
    if (editing) session.editMessage(pubkey, editing, text)
    else session.sendText(pubkey, text, replyTo ?? undefined)
    setText('')
    setEditing(null)
    setReplyTo(null)
  }

  // Chi sta scrivendo (avvisi recenti). Nei gruppi con i nomi.
  const typers = Object.entries(st.typing[pubkey] ?? {})
    .filter(([, until]) => until > Date.now())
    .map(([pk]) => (group ? memberNick(conv, pk) : conv.profile.nick))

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

  const sendGif = async (g: Gif) => {
    setGifOpen(false)
    setBusy(L.sendingGif)
    try {
      await session.sendMedia(pubkey, await downloadGif(g))
    } catch (e) {
      alert((e as Error).message)
    } finally {
      setBusy(null)
    }
  }

  const shareLoc = async () => {
    setAttach(null)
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
            <IconBack size={24} />
            {elsewhere > 0 && <span className="unread dot">{elsewhere}</span>}
          </button>
        )}
        <ConvBadge conv={conv} size={36} />
        <div className="grow" onClick={group ? () => setMembersOpen(true) : undefined} role={group ? 'button' : undefined}>
          <div className="who">{conv.profile.nick}</div>
          <div className={`sub ${typers.length ? 'typing' : ''}`}>
            {typers.length ? (
              group ? L.typingWho(typers) : L.typing
            ) : (
              <>
            {online ? (
              <span className="online-tag">{L.online}</span>
            ) : contact ? (
              <span className="verified-tag">
                <IconLock size={12} strokeWidth={2.2} /> {K.sub}
              </span>
            ) : biz ? (
              <span className="biz-tag">
                {t.biz.kinds[biz.kind]}
                {biz.address ? ` · ${biz.address}` : ''}
              </span>
            ) : secret ? (
              <span className="secret-tag">
                <IconLock size={12} strokeWidth={2.2} />{' '}
                {active ? S.sub : conv.status === 'outgoing' ? S.waiting : conv.status === 'incoming' ? S.request : S.ended}
              </span>
            ) : conv.verified ? (
              <span className="verified-tag">
                <IconCheck size={12} /> {t.verify.badge}
              </span>
            ) : (
              <>
            {active && <IconLock size={12} strokeWidth={2.2} />}
            {group
              ? active
                ? group.event
                  ? `${Date.now() < group.event ? t.event.ends(new Date(group.event).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })) : t.event.ended} · ${G.members(group.members.length)}`
                  : `${G.members(group.members.length)} · ${L.encrypted}`
                : G.status[conv.status]
              : active
                ? L.encrypted
                : conv.status === 'outgoing'
                  ? L.waitingAccept
                  : conv.status === 'incoming'
                    ? t.app.wantsToTalk
                    : L.inactive}
              </>
            )}
              </>
            )}
          </div>
        </div>
        {group && active && config.calls.enabled && group.members.length <= MAX_GROUP_MEMBERS && (
          <button
            className="icon accent"
            onClick={() => void session.groupCalls.join(pubkey)}
            disabled={inOtherCall}
            aria-label={t.gcall.start}
            title={inOtherCall ? t.gcall.busy : t.gcall.start}
          >
            <IconPhone size={21} />
          </button>
        )}
        {group && active && config.calls.enabled && group.members.length <= MAX_GROUP_MEMBERS && (
          <button
            className="icon accent"
            onClick={() => void session.groupCalls.join(pubkey, true)}
            disabled={inOtherCall}
            aria-label={t.gcall.startVideo}
            title={inOtherCall ? t.gcall.busy : t.gcall.startVideo}
          >
            <IconVideo size={23} />
          </button>
        )}
        {group && (
          <button className="icon accent" onClick={() => setMembersOpen(true)} aria-label={G.membersTitle} title={G.membersTitle}>
            <IconGroup size={23} />
          </button>
        )}
        {plain && active && config.calls.enabled && (
          <>
            <button className="icon accent" onClick={() => void session.calls.start(pubkey, false)} aria-label={t.call.startVoice} title={t.call.startVoice}>
              <IconPhone size={21} />
            </button>
            <button className="icon accent" onClick={() => void session.calls.start(pubkey, true)} aria-label={t.call.startVideo} title={t.call.startVideo}>
              <IconVideo size={23} />
            </button>
          </>
        )}
        <button className="icon" onClick={() => setMenu((m) => !m)} aria-label={L.menu}>
          <IconMore size={24} />
        </button>
        {menu && (
          <div className="menu" onClick={() => setMenu(false)}>
            {active && !biz && !shopMode && (!group || group.admin === session.me) && (
              <button onClick={() => setDisOpen(true)}>{L.disTitle}{conv.dis ? ` · ${L.disLabel(conv.dis)}` : ''}</button>
            )}
            {group ? (
              <>
                {group.event && <button onClick={() => setEventQr(true)}>{t.event.qr}</button>}
                {active && <button onClick={() => setParty('disco')}>{t.disco.menu}</button>}
                {active && <button onClick={() => setParty('wave')}>{t.wave.menu}</button>}
                <button onClick={() => setMembersOpen(true)}>{G.membersTitle}</button>
                <button className="danger" onClick={() => session.leaveGroup(pubkey)}>
                  {G.leave}
                </button>
                {group.admin === session.me && active && (
                  <button className="danger" onClick={() => confirm(G.deleteConfirm) && session.deleteGroup(pubkey)}>
                    {group.event ? G.deleteEvent : G.delete}
                  </button>
                )}
              </>
            ) : contact ? (
              <>
                <button onClick={() => session.closeChat(pubkey)}>{K.close}</button>
                <button className="danger" onClick={() => confirm(K.removeConfirm(conv.profile.nick)) && session.removeContact(pubkey)}>
                  {K.remove}
                </button>
                <button className="danger" onClick={() => session.block(pubkey)}>
                  {L.block}
                </button>
              </>
            ) : biz || shopMode ? (
              <>
                {biz && (
                  <button
                    onClick={() =>
                      setFollow(pubkey, followed[pubkey] ? null : { n: conv.profile.nick, k: biz.kind, ...(offer ? { offer } : {}) })
                    }
                  >
                    {followed[pubkey] ? t.biz.unfollow : t.biz.follow}
                  </button>
                )}
                <button onClick={() => session.closeChat(pubkey)}>{L.close}</button>
                <button className="danger" onClick={() => session.block(pubkey)}>
                  {L.block}
                </button>
                <button className="danger" onClick={() => setReporting(true)}>
                  {t.report.action}
                </button>
              </>
            ) : secret ? (
              <>
                {active && secret.code && <button onClick={() => setCodeOpen(true)}>{S.code}</button>}
                <button onClick={() => confirm(S.closeConfirm) && session.closeChat(pubkey)}>{S.close}</button>
                <button className="danger" onClick={() => session.block(pubkey)}>
                  {L.block}
                </button>
                <button className="danger" onClick={() => setReporting(true)}>
                  {t.report.action}
                </button>
              </>
            ) : (
              <>
                {active && !conv.cardSent && (
                  <button onClick={() => (vault.on ? void session.leaveCard(pubkey) : alert(K.needVault))}>{K.leave}</button>
                )}
                {active && <button onClick={() => void session.askSecret(pubkey).then((sid) => sid && openChat(sid))}>{S.action}</button>}
                {active && (
                  <button onClick={() => (st.approach[pubkey] ? session.stopApproach(pubkey) : session.askApproach(pubkey))}>
                    {st.approach[pubkey] ? `${t.near.stop} · ${t.near.action}` : t.near.ask}
                  </button>
                )}
                {active && <button onClick={() => setVerifying(true)}>{t.verify.action}</button>}
                {active && <button onClick={() => setBeacon(true)}>{t.beacon.action}</button>}
                {active && !session.mySafeDate() && <button onClick={() => setSafeOpen(true)}>{t.safe.action}</button>}
                <button onClick={() => session.closeChat(pubkey)}>{L.close}</button>
                <button className="danger" onClick={() => session.block(pubkey)}>
                  {L.block}
                </button>
                <button className="danger" onClick={() => setReporting(true)}>
                  {t.report.action}
                </button>
              </>
            )}
          </div>
        )}
      </header>

      {!wide && <Switcher current={pubkey} openChat={openChat} goTab={goTab} />}
      {!group && <ReportWarn pubkey={person} />}
      {plain && <SecretBar pubkey={pubkey} openChat={openChat} />}
      {plain && active && conv.card && !contacts[conv.card.pk] && (
        <div className="card-banner banner">
          <span className="grow">{K.banner(conv.profile.nick)}</span>
          <button
            className="pill-btn"
            onClick={() => {
              if (!vault.on) return alert(K.needVault)
              session.saveCard(pubkey)
              if (!conv.cardSent) void session.leaveCard(pubkey)
            }}
          >
            {conv.cardSent ? K.save : K.saveBoth}
          </button>
        </div>
      )}
      {biz && offer && (
        <div className="biz-offer banner">
          🔥 <b>{offer.text}</b> <span className="muted">· {t.biz.until(offerUntil(offer.until))}</span>
        </div>
      )}
      {plain && active && <NearBar pubkey={pubkey} />}
      {plain && active && <RouletteBar pubkey={pubkey} />}
      {plain && <SafeGuardBanner pubkey={pubkey} />}
      {plain && safeOpen && <SafeSheet withKey={pubkey} onClose={() => setSafeOpen(false)} />}
      {plain && active && !beacon && <BeaconBanner pubkey={pubkey} onOpen={() => setBeacon(true)} />}
      {plain && active && beacon && <BeaconScreen pubkey={pubkey} onClose={() => setBeacon(false)} />}

      {group && active && <DiscoBar gid={pubkey} />}
      {group && running && config.calls.enabled && (
        <div className="gcall-bar">
          <span className="live talk" />
          <span className="grow">{t.gcall.running(running.present.length + (myCallHere ? 1 : 0))}</span>
          {myCallHere ? (
            <button className="chip" onClick={() => session.groupCalls.setMinimized(false)}>
              {t.gcall.back}
            </button>
          ) : (
            <button className="chip answer" disabled={inOtherCall} onClick={() => void session.groupCalls.join(pubkey)}>
              <IconPhone size={15} /> {t.gcall.join}
            </button>
          )}
        </div>
      )}

      <div className="chat-body">
        {group ? (
          <div className="chat-intro">
            <p className="muted small">{G.how}</p>
          </div>
        ) : secret ? (
          <div className="chat-intro secret-intro">
            <p className="secret-intro-title">
              <IconLock size={16} strokeWidth={2.2} /> {S.title}
            </p>
            <p className="muted small">{S.how}</p>
            {secret.code && (
              <button className="secret-code" onClick={() => setCodeOpen(true)} aria-label={S.code}>
                <span className="muted small">{S.code}</span>
                <span className="code">{secret.code}</span>
              </button>
            )}
            {conv.status === 'incoming' && (
              <div className="actions">
                <button className="ghost" onClick={() => session.decline(pubkey)}>
                  {S.decline}
                </button>
                <button className="primary" onClick={() => void session.accept(pubkey)}>
                  {S.accept}
                </button>
              </div>
            )}
          </div>
        ) : contact ? (
          <div className="chat-intro">
            <p className="muted small">{K.intro(conv.profile.nick)}</p>
          </div>
        ) : (
          <div className="chat-intro">
            <p className="desc">{conv.profile.description}</p>
            <Tags tags={conv.profile.tags} />
          </div>
        )}
        {conv.status === 'outgoing' && session.me && (
          <div className="chat-wait">
            <WaitScene
              mode="signal"
              me={session.me}
              peer={pubkey}
              tone={matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'}
            />
            <p className="muted small">{secret ? S.waiting : L.waitingAccept}</p>
          </div>
        )}
        {conv.messages.map((m, i) => {
          // Nei gruppi il nome di chi scrive compare sul primo di una serie di messaggi.
          const prev = conv.messages[i - 1]
          const showAuthor = !!group && m.from === 'them' && !(prev?.from === 'them' && prev.author === m.author)
          return (
            <Bubble
              key={m.id}
              m={m}
              pubkey={pubkey}
              canReact={active}
              picking={reacting === m.id}
              onPick={(open) => setReacting(open ? m.id : null)}
              onOpen={setViewing}
              onReply={(id) => (setEditing(null), setReplyTo(id))}
              onEdit={(id, tx) => (setReplyTo(null), setEditing(id), setText(tx))}
              author={showAuthor ? { pk: m.author ?? '', nick: memberNick(conv, m.author) } : undefined}
              hold={!!secret}
            />
          )
        })}
        {biz && active && <QuickReplies conv={conv} />}
        {busy && <div className="sys">{busy}</div>}
        <div ref={endRef} />
      </div>

      {active && gifOpen && <GifPicker onPick={sendGif} onClose={() => setGifOpen(false)} />}

      {active && attach === 'menu' && (
        <div className="sheet">
          <div className="pick-list">
            {filesOk && (
              <button className="pick" onClick={() => (setAttach(null), anyRef.current?.click())}>
                📄 {t.files.sendFile}
              </button>
            )}
            {filesOk && canPickFolder() && (
              <>
                <button className="pick" disabled={!conv.caps?.dir} onClick={() => (setAttach(null), dirRef.current?.click())}>
                  📁 {t.files.sendFolder}
                </button>
                {!conv.caps?.dir && (
                  <p className="muted small pick-note">{conv.caps ? t.files.folderNo(conv.profile.nick) : t.files.folderUnknown}</p>
                )}
              </>
            )}
            {filesOk && <p className="muted small">{t.files.hint}</p>}
            {!contact && (
              <button className="pick" onClick={shareLoc}>
                <IconPin size={18} /> {t.meet.sendLocation}
              </button>
            )}
            {!secret && !contact && (
              <button className="pick" onClick={() => setAttach('meet')}>
                <IconClock size={18} /> {t.meet.propose}
              </button>
            )}
          </div>
          <button className="ghost" onClick={() => setAttach(null)}>
            {t.common.cancel}
          </button>
        </div>
      )}
      {active && attach === 'meet' && <MeetSheet pubkey={pubkey} onClose={() => setAttach(null)} />}

      {active && picked && (
        <div className="sheet">
          <div className="sheet-title">{L.howSend(pickedVideo)}</div>
          <div className="timer-row">
            <button className="chip" onClick={() => sendPicked()}>
              {L.normal}
            </button>
            {VIEW_TIMERS.map((t) => (
              <button key={t} className="chip hot" onClick={() => sendPicked(t)}>
                <IconFlame size={15} /> {t} s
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
          <button
            type="button"
            className="icon"
            onClick={() => (setPicked(null), setGifOpen(false), setAttach((a) => (a ? null : 'menu')))}
            title={t.files.attach}
            aria-label={t.files.attach}
          >
            <IconClip />
          </button>
          {filesOk && (
            <>
              <input
                ref={anyRef}
                type="file"
                multiple
                hidden
                onChange={(e) => {
                  const fs = [...(e.target.files ?? [])]
                  e.target.value = ''
                  if (fs.length) session.sendFiles(pubkey, fs)
                }}
              />
              <input
                ref={dirRef}
                type="file"
                hidden
                {...{ webkitdirectory: '' }}
                onChange={(e) => {
                  const fs = [...(e.target.files ?? [])]
                  e.target.value = ''
                  if (fs.length) session.sendFiles(pubkey, fs)
                }}
              />
            </>
          )}
          <button
            type="button"
            className="icon"
            onClick={() => fileRef.current?.click()}
            title={L.sendMedia}
            aria-label={L.sendMedia}
          >
            <IconCamera />
          </button>
          {config.gifs.enabled && (
            <button
              type="button"
              className="icon gif-btn"
              onClick={() => (setPicked(null), setGifOpen((o) => !o))}
              title={L.gif}
              aria-label={L.gif}
            >
              GIF
            </button>
          )}
          <input
            ref={fileRef}
            type="file"
            accept="image/*,video/mp4,video/quicktime,video/webm"
            hidden
            onChange={(e) => onPick(e.target.files?.[0])}
          />
          {(editing || replyTo) && (() => {
            const q = conv.messages.find((x) => x.id === (editing ?? replyTo))
            const qt = q && q.from !== 'system' ? (q.kind === 'text' ? q.text : '📎') : ''
            return (
              <div className="compose-ctx">
                <span><b>{editing ? L.editing : L.replyingTo}</b> {qt.slice(0, 80)}</span>
                <button type="button" className="link" onClick={() => (setEditing(null), setReplyTo(null), editing && setText(''))} aria-label={L.cancel}>✕</button>
              </div>
            )
          })()}
          <input
            className="grow"
            value={text}
            onChange={(e) => {
              setText(e.target.value)
              if (e.target.value.trim()) session.typing(pubkey)
            }}
            placeholder={L.messagePh}
            maxLength={2000}
          />
          {text.trim() ? (
            <button className="send" type="submit" aria-label={L.send} title={L.send}>
              <IconSend size={18} />
            </button>
          ) : (
            <VoiceButton pubkey={pubkey} />
          )}
        </form>
      ) : conv.status === 'incoming' && !secret ? (
        <div className="composer incoming">
          <button
            className="ghost"
            onClick={() => (group ? session.declineGroup(pubkey) : void session.decline(pubkey), back())}
          >
            {t.chats.decline}
          </button>
          <button className="primary" onClick={() => void (group ? session.acceptGroup(pubkey) : session.accept(pubkey))}>
            {group ? G.join : t.chats.accept}
          </button>
        </div>
      ) : (
        <div className="composer muted center">
          {group
            ? conv.status === 'outgoing' ? t.zone.joining : G.ended
            : secret
              ? conv.status === 'outgoing' ? S.waiting : conv.status === 'incoming' ? S.request : S.ended
              : conv.status === 'outgoing' ? L.canWriteAfter : L.ended}
        </div>
      )}

      {verifying && <VerifySheet pubkey={pubkey} onClose={() => setVerifying(false)} />}
      {reporting && <ReportSheet pubkey={person} onClose={() => setReporting(false)} />}
      {shielded && (
        <div className="secret-shield" role="status">
          <IconLock size={34} strokeWidth={1.8} />
          <p>{S.shield}</p>
        </div>
      )}
      {secret?.code && codeOpen && (
        <div className="sheet-backdrop" onClick={() => setCodeOpen(false)}>
          <div className="sheet" role="dialog" aria-label={S.code} onClick={(e) => e.stopPropagation()}>
            <div className="sheet-title">{S.code}</div>
            <p className="secret-code big">
              <span className="code">{secret.code}</span>
            </p>
            <p className="muted small">{S.codeHint}</p>
            <button className="ghost" onClick={() => setCodeOpen(false)}>
              {S.done}
            </button>
          </div>
        </div>
      )}
      {disOpen && (
        <div className="sheet-backdrop" onClick={() => setDisOpen(false)}>
          <div className="sheet" onClick={(e) => e.stopPropagation()}>
            <div className="sheet-title">{L.disTitle}</div>
            {DISAPPEAR_OPTIONS.map((s) => (
              <button key={s} className={(conv.dis ?? 0) === s ? 'chip on' : 'chip'} onClick={() => (session.setDisappear(pubkey, s), setDisOpen(false))}>
                {L.disLabel(s)}
              </button>
            ))}
          </div>
        </div>
      )}
      {reacting && <div className="react-backdrop" onClick={() => setReacting(null)} />}

      {group && membersOpen && <Members gid={pubkey} onClose={() => setMembersOpen(false)} />}
      {group?.event && eventQr && <EventQrSheet gid={pubkey} onClose={() => setEventQr(false)} />}
      {group && party === 'disco' && <DiscoSheet gid={pubkey} onClose={() => setParty(null)} />}
      {group && party === 'wave' && <LightSheet gid={pubkey} onClose={() => setParty(null)} />}

      {viewingMsg && (
        <TimedViewer pubkey={pubkey} m={viewingMsg} onClose={() => setViewing(null)} />
      )}
    </div>
  )
}

/**
 * Chat segreta: appena l'app perde il primo piano (multitasking, notifiche, altra finestra) lo
 * schermo si copre, così l'anteprima che il sistema salva per il multitasking non la mostra.
 */
function useShield(on: boolean) {
  const [hidden, setHidden] = useState(false)
  useEffect(() => {
    if (!on) return setHidden(false)
    const hide = () => setHidden(true)
    const check = () => setHidden(document.visibilityState !== 'visible')
    const back = () => setHidden(false)
    window.addEventListener('blur', hide)
    window.addEventListener('pagehide', hide)
    window.addEventListener('focus', back)
    window.addEventListener('pageshow', check)
    document.addEventListener('visibilitychange', check)
    return () => {
      window.removeEventListener('blur', hide)
      window.removeEventListener('pagehide', hide)
      window.removeEventListener('focus', back)
      window.removeEventListener('pageshow', check)
      document.removeEventListener('visibilitychange', check)
    }
  }, [on])
  return on && hidden
}

/** Nella chat normale: proposta di chat segreta in arrivo, o chat segreta già aperta con questa persona. */
function SecretBar({ pubkey, openChat }: { pubkey: string; openChat: (pk: string) => void }) {
  const st = useSession()
  const S = useI18n().t.secret
  const sc = Object.values(st.convs).find((c) => c.secret?.peer === pubkey && c.status !== 'closed' && c.status !== 'declined')
  if (!sc) return null
  return (
    <div className="secret-bar">
      <IconLock size={16} strokeWidth={2.2} />
      <span className="grow small">{sc.status === 'incoming' ? S.theyAsked : sc.status === 'outgoing' ? S.waiting : S.sub}</span>
      {sc.status === 'incoming' && (
        <button className="chip" onClick={() => session.decline(sc.pubkey)}>
          {S.decline}
        </button>
      )}
      <button
        className="chip answer"
        onClick={() => {
          if (sc.status === 'incoming') void session.accept(sc.pubkey)
          openChat(sc.pubkey)
        }}
      >
        {sc.status === 'incoming' ? S.accept : S.open}
      </button>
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
          title={c.status === 'incoming' ? L.requestHint : convPreview(c, lastMessage(c))}
        >
          <ConvBadge conv={c} size={18} />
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

const deliveryIcon: Record<Delivery, React.ReactNode> = {
  sending: <IconClock size={12} strokeWidth={2.2} />,
  sent: <IconCheck size={13} />,
  delivered: <IconDoubleCheck size={15} />,
  failed: <IconAlert size={12} strokeWidth={2.2} />,
}

type Author = { pk: string; nick: string }

type BubbleProps = {
  m: Msg
  pubkey: string
  onOpen: (id: string) => void
  onReply: (id: string) => void
  onEdit: (id: string, text: string) => void
  author?: Author
  canReact: boolean
  picking: boolean
  onPick: (open: boolean) => void
  /** Chat segreta: foto e video ricevuti si vedono solo tenendo premuto. */
  hold?: boolean
}

/** Pressione lunga (touch) o tasto destro: apre la barra delle reazioni. */
function useLongPress(onLong: () => void) {
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const cancel = () => clearTimeout(timer.current)
  return {
    onTouchStart: () => {
      cancel()
      timer.current = setTimeout(() => {
        try {
          navigator.vibrate?.(15)
        } catch {
          /* non supportato */
        }
        onLong()
      }, 450)
    },
    onTouchEnd: cancel,
    onTouchMove: cancel,
    onTouchCancel: cancel,
    onContextMenu: (e: React.MouseEvent) => {
      // Sui link e sui media resta il menu del sistema (salva, copia).
      if ((e.target as HTMLElement).closest('a, img, video')) return
      e.preventDefault()
      onLong()
    },
  }
}

/** Listino di un'attività (menu, catalogo, servizi). */
function CatalogBody({ m }: { m: Extract<Msg, { kind: 'menu' }> }) {
  return (
    <div className="catalog">
      <div className="catalog-title">{m.cat.title}</div>
      {m.cat.sections.map((s, i) => (
        <div key={i} className="catalog-sec">
          {s.n && <div className="catalog-sec-title">{s.n}</div>}
          {s.items.map((it, j) => (
            <div key={j} className="catalog-item">
              <div className="catalog-row">
                <span className="catalog-name">{it.n}</span>
                {it.p && <span className="catalog-price">{it.p}</span>}
              </div>
              {it.d && <div className="catalog-desc">{it.d}</div>}
            </div>
          ))}
        </div>
      ))}
      {m.cat.note && <div className="catalog-note">{m.cat.note}</div>}
    </div>
  )
}

/** Risposte rapide proposte dall'attività: un tocco e partono. */
function QuickReplies({ conv }: { conv: Conv }) {
  // Dopo l'ultima risposta dell'attività: le scelte del suo ultimo messaggio di testo (un listino o
  // una posizione arrivati dopo non le tolgono; un testo senza scelte sì).
  const msgs = conv.messages.filter((m) => m.from !== 'system')
  if (msgs.at(-1)?.from !== 'them') return null
  let list: string[] | undefined
  for (let i = msgs.length - 1; i >= 0; i--) {
    const m = msgs[i]
    if (m.from !== 'them' || m.kind !== 'text') continue
    list = m.qr
    break
  }
  if (!list?.length) return null
  return (
    <div className="quick-replies">
      {list.map((q) => (
        <button key={q} className="chip" onClick={() => session.sendText(conv.pubkey, q)}>
          {q}
        </button>
      ))}
    </div>
  )
}

/** Messaggio citato: se è ancora qui, il testo attuale; altrimenti l'estratto ricevuto. */
function QuoteBox({ rp, pubkey }: { rp: { m: string; t: string }; pubkey: string }) {
  const orig = session.getState().convs[pubkey]?.messages.find((x) => x.id === rp.m)
  const t = orig && orig.from !== 'system' && orig.kind === 'text' ? orig.text : rp.t
  return <blockquote className="quote">{t.slice(0, 120) || '📎'}</blockquote>
}

function Bubble({ m, pubkey, onOpen, onReply, onEdit, author, canReact, picking, onPick, hold = false }: BubbleProps) {
  const L = useI18n().t.chat
  const press = useLongPress(() => canReact && onPick(true))
  const time = new Date(m.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  if (m.from === 'system') return <div className="sys">{m.text}</div>
  const hue = author ? parseInt(author.pk.slice(0, 6), 16) % 360 : 0
  const mine = session.me ? m.reactions?.[session.me] : undefined
  // Reazioni raggruppate: emoji → quante.
  const counts = Object.values(m.reactions ?? {}).reduce<Record<string, number>>((a, e) => ((a[e] = (a[e] ?? 0) + 1), a), {})
  return (
    <div className={`bubble ${m.from} ${author ? 'first' : ''} ${picking ? 'picking' : ''} ${Object.keys(counts).length ? 'has-rx' : ''}`} {...press}>
      {picking && (
        <div className="react-bar" role="toolbar" aria-label={L.react} onClick={(e) => e.stopPropagation()}>
          {REACTIONS.map((e) => (
            <button
              key={e}
              className={mine === e ? 'on' : ''}
              onClick={() => (session.react(pubkey, m.id, e as Reaction), onPick(false))}
              aria-label={e}
            >
              {e}
            </button>
          ))}
        </div>
      )}
      {picking && (
        <div className="msg-actions" onClick={(e) => e.stopPropagation()}>
          <button className="link" onClick={() => (onReply(m.id), onPick(false))}>{L.reply}</button>
          {m.kind === 'text' && session.canAmend(pubkey, m.id) && (
            <button className="link" onClick={() => (onEdit(m.id, m.text), onPick(false))}>{L.editMsg}</button>
          )}
          {session.canAmend(pubkey, m.id) && (
            <button className="link" onClick={() => (onPick(false), confirm(L.deleteMsgConfirm) && session.deleteMessage(pubkey, m.id))}>{L.deleteMsg}</button>
          )}
        </div>
      )}
      {author && (
        <span className="author" style={{ '--author-hue': hue } as React.CSSProperties}>
          <Badge pubkey={author.pk} size={16} />
          {author.nick}
        </span>
      )}
      {m.kind === 'text' && m.reply && <QuoteBox rp={m.reply} pubkey={pubkey} />}
      {m.kind === 'text' && <span className="text">{m.text}</span>}
      {m.kind === 'loc' && <LocBody m={m} />}
      {m.kind === 'meet' && <MeetBody m={m} pubkey={pubkey} />}
      {m.kind === 'menu' && <CatalogBody m={m} />}
      {m.kind === 'file' && <FileBody m={m} />}
      {m.kind === 'media' && m.media === 'audio' && <VoiceBody m={m} />}
      {m.kind === 'media' && m.media === 'pdf' && <PdfBody m={m} />}
      {m.kind === 'media' && m.media !== 'audio' && m.media !== 'pdf' && (m.ttl ? <TimedBody m={m} onOpen={() => onOpen(m.id)} /> : <MediaBody m={m} hold={hold && m.from === 'them'} />)}
      <span className="time">
        {m.kind === 'text' && m.edited && <i className="edited">{L.edited} · </i>}
        {time}
        {m.delivery && (
          <span className={`tick ${m.delivery}`} title={L.delivery[m.delivery]}>
            {deliveryIcon[m.delivery]}
          </span>
        )}
      </span>
      {m.delivery === 'failed' && (
        <button className="link" onClick={() => session.retry(pubkey, m.id)}>
          {L.retry}
        </button>
      )}
      {Object.keys(counts).length > 0 && (
        <span className="rx" onClick={() => canReact && onPick(true)}>
          {Object.entries(counts).map(([e, n]) => (
            <span key={e} className={mine === e ? 'mine' : ''}>
              {e}
              {n > 1 && <b>{n}</b>}
            </span>
          ))}
        </span>
      )}
    </div>
  )
}

const MEET_IN = [15, 30, 60, 120]

/** "Ci vediamo qui": luogo, fra quanto, posizione facoltativa. */
function MeetSheet({ pubkey, onClose }: { pubkey: string; onClose: () => void }) {
  const { t } = useI18n()
  const M = t.meet
  const [place, setPlace] = useState('')
  const [mins, setMins] = useState(30)
  const [pos, setPos] = useState(false)
  const [busy, setBusy] = useState(false)
  const send = async () => {
    setBusy(true)
    await session.proposeMeet(pubkey, place, mins, pos)
    setBusy(false)
    onClose()
  }
  return (
    <div className="sheet meet-sheet">
      <div className="sheet-title">{M.propose}</div>
      <label className="field">
        <span>{M.place}</span>
        <input autoFocus value={place} maxLength={MAX_MEET_PLACE} placeholder={M.placePh} onChange={(e) => setPlace(e.target.value)} />
      </label>
      <div className="field-label">{M.when}</div>
      <div className="timer-row" role="radiogroup" aria-label={M.when}>
        {MEET_IN.map((m) => (
          <button key={m} type="button" role="radio" aria-checked={mins === m} className={`chip ${mins === m ? 'on' : ''}`} onClick={() => setMins(m)}>
            {M.inMin(m)}
          </button>
        ))}
      </div>
      <label className="toggle">
        <input type="checkbox" checked={pos} onChange={(e) => setPos(e.target.checked)} />
        <span>
          <b>{M.usePos}</b>
          <span className="muted small">{M.usePosHint}</span>
        </span>
      </label>
      <div className="actions">
        <button className="ghost" onClick={onClose}>
          {t.common.cancel}
        </button>
        <button className="primary" disabled={!place.trim() || busy} onClick={() => void send()}>
          {M.send}
        </button>
      </div>
    </div>
  )
}

function MeetBody({ m, pubkey }: { m: Extract<Msg, { kind: 'meet' }>; pubkey: string }) {
  const st = useSession()
  const M = useI18n().t.meet
  const conv = st.convs[pubkey]
  const me = session.me ?? ''
  const past = Date.now() > m.meetAt + 3600_000
  const time = new Date(m.meetAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  const name = (pk: string) => (pk === me ? M.you : conv?.group ? memberNick(conv, pk) : (conv?.profile.nick ?? '—'))
  const yes = Object.entries(m.answers).filter(([, ok]) => ok).map(([pk]) => name(pk))
  const no = Object.entries(m.answers).filter(([, ok]) => !ok).map(([pk]) => name(pk))
  const mine = m.answers[me]
  const url =
    m.lat !== undefined && m.lon !== undefined
      ? `https://www.openstreetmap.org/?mlat=${m.lat.toFixed(6)}&mlon=${m.lon.toFixed(6)}#map=18/${m.lat.toFixed(6)}/${m.lon.toFixed(6)}`
      : null
  return (
    <span className="text meet">
      <span className="meet-title with-icon">
        <IconPin size={16} /> <b>{m.place}</b>
      </span>
      <span className="small">{past ? M.past : M.at(time)}</span>
      {url && (
        <a href={url} target="_blank" rel="noopener noreferrer">
          {M.map}
        </a>
      )}
      {yes.length > 0 && <span className="small">{M.yes(yes.join(', '))}</span>}
      {no.length > 0 && <span className="small muted-on">{M.no(no.join(', '))}</span>}
      {!past && m.from === 'them' && conv?.status === 'active' && (
        <span className="meet-actions">
          <button className={`chip ${mine === true ? 'on' : ''}`} onClick={() => session.answerMeet(pubkey, m.id, true)}>
            {M.accept}
          </button>
          <button className={`chip ${mine === false ? 'on' : ''}`} onClick={() => session.answerMeet(pubkey, m.id, false)}>
            {M.decline}
          </button>
        </span>
      )}
    </span>
  )
}

const pct = (p?: number) => `${Math.round((p ?? 0) * 100)}%`

/** Foto e video ricevuti: niente menu "Salva", trascinamento, download, picture-in-picture. */
const noSave = (e: React.SyntheticEvent) => e.preventDefault()

function MediaBody({ m, hold = false }: { m: MediaMsg; hold?: boolean }) {
  const { t } = useI18n()
  const L = t.chat
  const mine = m.from === 'me'
  const label = m.media === 'video' ? t.common.video : t.common.photo
  const [held, setHeld] = useState(false)
  const video = useRef<HTMLVideoElement>(null)
  const show = (on: boolean) => {
    setHeld(on)
    const v = video.current
    if (!v) return
    if (on) void v.play().catch(() => {})
    else v.pause()
  }
  // Lasciato il telefono (app in secondo piano, altra finestra): si richiude subito.
  useEffect(() => {
    if (!hold) return
    const off = () => show(false)
    window.addEventListener('blur', off)
    document.addEventListener('visibilitychange', off)
    return () => {
      window.removeEventListener('blur', off)
      document.removeEventListener('visibilitychange', off)
    }
  }, [hold])
  // Tenere premuto: il dito resta sul contenuto, che si vede solo finché non si alza.
  // Il tocco non arriva al fumetto (lì la pressione lunga apre le reazioni).
  const holdProps = hold && m.url && m.state === 'ready'
    ? {
        onPointerDown: (e: React.PointerEvent) => {
          e.preventDefault()
          e.stopPropagation()
          try {
            ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
          } catch {
            /* non supportato */
          }
          show(true)
        },
        onPointerUp: () => show(false),
        onPointerCancel: () => show(false),
        onLostPointerCapture: () => show(false),
        onTouchStart: (e: React.TouchEvent) => e.stopPropagation(),
        onKeyDown: (e: React.KeyboardEvent) => (e.key === ' ' || e.key === 'Enter') && (e.preventDefault(), show(true)),
        onKeyUp: () => show(false),
        onBlur: () => show(false),
        tabIndex: 0,
        role: 'button',
        'aria-label': t.secret.holdHint,
        'aria-pressed': held,
      }
    : {}
  return (
    <div
      className={`xfer nosave ${hold ? 'hold' : ''} ${held ? 'held' : ''}`}
      onContextMenu={noSave}
      onDragStart={noSave}
      {...holdProps}
    >
      {hold && m.url && m.state === 'ready' && !held && (
        <span className="hold-hint" aria-hidden>
          <IconLock size={15} strokeWidth={2.2} /> {t.secret.holdHint}
        </span>
      )}
      {m.url &&
        (m.media === 'video' ? (
          <video
            ref={video}
            src={m.url}
            controls={!hold}
            loop={hold}
            playsInline
            preload="metadata"
            className={m.state === 'loading' ? 'dim' : ''}
            disablePictureInPicture
            disableRemotePlayback
            controlsList="nodownload noplaybackrate noremoteplayback"
            onContextMenu={noSave}
          />
        ) : (
          <>
            <img className={m.state === 'loading' ? 'dim' : ''} src={m.url} alt={L.shared(label)} draggable={false} onContextMenu={noSave} />
            {/* Velo trasparente: il tocco lungo e il tasto destro colpiscono lui, non l'immagine. */}
            <span className="nosave-veil" aria-hidden />
          </>
        ))}
      {m.state === 'loading' && (
        <span className="text">
          {m.media === 'video' ? <IconVideo size={16} /> : <IconCamera size={16} />}{' '}
          {mine ? L.uploading : L.downloading(pct(m.progress))}
        </span>
      )}
      {m.state === 'failed' && (
        <span className="text with-icon">
          <IconAlert size={16} /> {m.note ?? L.unavailable(label)}
        </span>
      )}
      {m.state === 'ready' && m.note && <span className="small muted-on">{m.note}</span>}
    </div>
  )
}

/** Documento PDF di un'attività: si apre nel visualizzatore del browser o si salva. */
function PdfBody({ m }: { m: MediaMsg }) {
  const { t } = useI18n()
  const L = t.chat
  const name = m.name ?? t.common.pdf
  const kb = m.size ? (m.size > 1_000_000 ? `${(m.size / 1_048_576).toFixed(1)} MB` : `${Math.max(1, Math.round(m.size / 1024))} KB`) : ''
  return (
    <div className="pdf-card">
      <span className="pdf-icon" aria-hidden>
        PDF
      </span>
      <span className="pdf-meta">
        <span className="pdf-name">{name}</span>
        <span className="pdf-sub">
          {m.state === 'loading' ? L.downloading(pct(m.progress)) : m.state === 'failed' ? (m.note ?? L.unavailable(t.common.pdf)) : kb}
        </span>
      </span>
      {m.state === 'ready' && m.url && (
        <a className="pdf-open" href={m.url} target="_blank" rel="noopener noreferrer" download={name.endsWith('.pdf') ? name : `${name}.pdf`}>
          {L.openPdf}
        </a>
      )}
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
        <span className="with-icon">
          <IconFlame size={16} /> {L.timedSent(what, m.ttl ?? 0)}
        </span>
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
  if (m.opened) {
    return (
      <span className="text muted-on with-icon">
        <IconFlame size={16} /> {L.seenByMe(what)}
      </span>
    )
  }
  if (m.state === 'failed') {
    return (
      <span className="text with-icon">
        <IconAlert size={16} /> {m.note ?? L.unavailable(what)}
      </span>
    )
  }
  if (m.state === 'loading') {
    return (
      <span className="text with-icon">
        <IconFlame size={16} /> {L.timedDownloading(what, pct(m.progress))}
      </span>
    )
  }
  return (
    <button className="timed-open" onClick={onOpen}>
      <span>
        <span className="with-icon">
          <IconFlame size={17} /> <b>{L.timedLabel(what)}</b> · {m.ttl} s
        </span>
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
    <div className="viewer nosave" onClick={close} onContextMenu={block} onDragStart={block}>
      <div className="viewer-count">{left}</div>
      {m.url &&
        (m.media === 'video' ? (
          <video
            src={m.url}
            autoPlay
            playsInline
            disablePictureInPicture
            disableRemotePlayback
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
  if (expired) {
    return (
      <span className="text with-icon muted-on">
        <IconPin size={16} /> {L.locExpired}
      </span>
    )
  }
  const until = new Date(m.exp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  const url = `https://www.openstreetmap.org/?mlat=${m.lat.toFixed(6)}&mlon=${m.lon.toFixed(6)}#map=18/${m.lat.toFixed(6)}/${m.lon.toFixed(6)}`
  return (
    <span className="text">
      <span className="with-icon">
        <IconPin size={16} /> {L.locValid(Math.round(m.acc), until)}
      </span>
      <br />
      <a href={url} target="_blank" rel="noopener noreferrer">
        {L.openMap}
      </a>
    </span>
  )
}

/** Membri del gruppo: chi gestisce, inviti in attesa, invito di altre persone, uscita. */
function Members({ gid, onClose }: { gid: string; onClose: () => void }) {
  const st = useSession()
  const { t } = useI18n()
  const G = t.groups
  const conv = st.convs[gid]
  const g = conv?.group
  if (!conv || !g) return null
  const me = session.me
  const amAdmin = g.admin === me && conv.status === 'active'
  const full = g.members.length + g.invited.length >= MAX_GROUP_MEMBERS
  const candidates = amAdmin && !full ? session.groupCandidates(gid) : []

  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet group-sheet" onClick={(e) => e.stopPropagation()} role="dialog" aria-label={G.membersTitle}>
        <div className="sheet-title">
          {conv.profile.nick} · {G.members(g.members.length)}
        </div>
        <div className="pick-list">
          {g.members.map((m) => (
            <div key={m.pk} className="pick static">
              <Badge pubkey={m.pk} size={30} />
              <span className="grow">
                {m.n}
                {m.pk === me && <span className="muted small"> · {G.you}</span>}
                {m.pk === g.admin && <span className="role">{G.admin}</span>}
              </span>
              {amAdmin && m.pk !== me && (
                <button className="link danger" onClick={() => session.removeFromGroup(gid, m.pk)}>
                  {G.remove}
                </button>
              )}
            </div>
          ))}
        </div>

        {g.invited.length > 0 && (
          <>
            <div className="field-label">{G.pending}</div>
            <div className="pick-list">
              {g.invited.map((m) => (
                <div key={m.pk} className="pick static dim">
                  <Badge pubkey={m.pk} size={30} />
                  <span className="grow">{m.n}</span>
                  {amAdmin && (
                    <button className="link" onClick={() => session.removeFromGroup(gid, m.pk)}>
                      {G.withdraw}
                    </button>
                  )}
                </div>
              ))}
            </div>
          </>
        )}

        {conv.status === 'active' && (
          <>
            <div className="field-label">{G.inviteMore}</div>
            {!amAdmin ? (
              <p className="muted small">{G.onlyAdminInvites}</p>
            ) : full ? (
              <p className="muted small">{G.full(MAX_GROUP_MEMBERS)}</p>
            ) : candidates.length === 0 ? (
              <p className="muted small">{G.noCandidates}</p>
            ) : (
              <div className="pick-list">
                {candidates.map((m) => (
                  <div key={m.pk} className="pick static">
                    <Badge pubkey={m.pk} size={30} />
                    <span className="grow">{m.n}</span>
                    <button className="chip" onClick={() => void session.inviteToGroup(gid, m.pk)}>
                      {G.invite}
                    </button>
                  </div>
                ))}
              </div>
            )}
          </>
        )}

        <p className="muted small">{G.how}</p>
        <div className="actions">
          <button className="ghost danger" onClick={() => (session.leaveGroup(gid), onClose())}>
            {G.leave}
          </button>
          <button className="primary" onClick={onClose}>
            {t.call.close}
          </button>
        </div>
      </div>
    </div>
  )
}
