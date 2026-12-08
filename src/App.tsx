import { DiscoAudio, LightOverlay } from './ui/Party'
import { termsAccepted } from './lib/terms'
import { SafeOverlay } from './ui/Safe'
import { useCallback, useEffect, useRef, useState } from 'react'
import { session, type Conv } from './lib/session'
import { Chat } from './ui/Chat'
import { ChatsTab, PeersTab } from './ui/Nearby'
import { ProfileTab } from './ui/Profile'
import { AdBanner, BottomDock } from './ui/site'
import { CallScreen } from './ui/CallScreen'
import { GroupCallScreen } from './ui/GroupCallScreen'
import { IconChat, IconNearby, IconPerson, Logo } from './ui/icons'
import { Setup } from './ui/Setup'
import { Badge, ConvBadge, convPreview, lastMessage, memberNick, pendingElsewhere, useSession, useWide } from './ui/common'
import { tr, useI18n } from './i18n'
import { OPEN_EVENT, openFromUrl } from './lib/notify'
import { Guard } from './ui/Guard'
import { Tour } from './ui/Tour'
import { CounterTab } from './ui/Shop'
import { shopWasOpen } from './lib/shop'
import { isStandalone } from './lib/warm'
import { LockGate } from './ui/Lock'
import { isLocked, useLocked } from './lib/lock'

type Toast = { id: number; pubkey: string; nick: string; text: string }
export type Tab = 'peers' | 'chats' | 'profile'

export default function App() {
  return (
    <>
      <AppInner />
      <LockGate />
    </>
  )
}

function AppInner() {
  const locked = useLocked()
  const resumed = useRef(false)
  const st = useSession()
  const { t } = useI18n()
  const wide = useWide()
  const [chat, setChat] = useState<string | null>(null)
  const [tab, setTab] = useState<Tab>('peers')
  const back = useCallback(() => setChat(null), [])
  const goTab = useCallback((t: Tab) => (setChat(null), setTab(t)), [])
  const on = st.status === 'probing' || st.status === 'locating' || st.status === 'online'
  const shop = st.mode === 'shop'
  const toasts = useChatAlerts(st.convs, chat)

  // Mantiene lo schermo acceso mentre si è disponibili (se supportato).
  useEffect(() => {
    if (!on || !('wakeLock' in navigator)) return
    let lock: WakeLockSentinel | null = null
    const acquire = () => navigator.wakeLock.request('screen').then((l) => (lock = l)).catch(() => {})
    const onVis = () => document.visibilityState === 'visible' && acquire()
    acquire()
    document.addEventListener('visibilitychange', onVis)
    return () => {
      document.removeEventListener('visibilitychange', onVis)
      void lock?.release()
    }
  }, [on])

  // Tocco su una notifica: apre quella chat (appena esiste, anche dopo la ripresa della sessione).
  const [pendingOpen, setPendingOpen] = useState<string | null>(() => openFromUrl())
  useEffect(() => {
    const onOpen = (e: Event) => setPendingOpen((e as CustomEvent<string>).detail)
    window.addEventListener(OPEN_EVENT, onOpen)
    return () => window.removeEventListener(OPEN_EVENT, onOpen)
  }, [])
  useEffect(() => {
    if (!pendingOpen) return
    // Notifica di un'offerta di un'attività con cui non ho ancora una chat: la apro.
    if (!st.convs[pendingOpen] && st.biz[pendingOpen]) void session.contactBiz(pendingOpen)
    if (!st.convs[pendingOpen]) return
    const c = st.convs[pendingOpen]
    if (c.status === 'incoming') setTab('chats')
    else setChat(pendingOpen)
    setPendingOpen(null)
  }, [pendingOpen, st.convs, st.biz])

  // Link d'invito, d'evento o di un'attività (#invite=… / #event=… / #biz=…): si usa appena la sessione è pronta.
  useEffect(() => {
    if (session.openLink(location.hash)) history.replaceState(null, '', location.pathname + location.search)
  }, [])
  // Chat aperta da un link: la mostro.
  useEffect(() => {
    if (!st.openRequest || !st.convs[st.openRequest]) return
    setTab('chats')
    setChat(st.openRequest)
    session.clearOpenRequest()
  }, [st.openRequest, st.convs])

  // Browser riaperto con una sessione salvata: si riprende da soli, chat comprese.
  useEffect(() => {
    // Con il blocco attivo si riprende solo dopo il PIN.
    if (locked || isLocked() || resumed.current) return
    resumed.current = true
    // Ripresa automatica solo se la maggiore età è già confermata su questo dispositivo.
    // Il negozio era aperto (tablet al bancone ricaricato o riavviato): si riapre da solo.
    if (shopWasOpen() && termsAccepted()) void session.activate(false, true)
    else if (session.hasSaved() && termsAccepted()) void session.activate()
  }, [locked])

  useEffect(() => {
    if (on) return
    setChat(null)
    setTab('peers')
  }, [on])

  const header = (
    <header className="top">
      <div className="brand">
        <Logo />
        DuePassiQui
      </div>
      <StatusPill />
    </header>
  )

  if (!on) {
    return (
      <div className="app">
        {header}
        <Guard area>
          <Setup />
        </Guard>
        <Guard silent>
          <Tour />
        </Guard>
      </div>
    )
  }

  const toastLayer = (
    <>
      <Guard silent><Toasts toasts={toasts.list} onOpen={(pk) => (toasts.dismissFor(pk), setChat(pk))} /></Guard>
      <Guard silent><CallScreen /></Guard>
      <Guard silent><GroupCallScreen /></Guard>
      <Guard silent><SafeOverlay openChat={setChat} /></Guard>
      <Guard silent><DiscoAudio /></Guard>
      <Guard silent><LightOverlay /></Guard>
      <Guard silent><Tour /></Guard>
    </>
  )

  const tabContent = (
    <Guard area resetKey={tab}>
      {tab === 'peers' ? (
        shop ? <CounterTab /> : <PeersTab openChat={setChat} />
      ) : tab === 'chats' ? (
        <ChatsTab openChat={setChat} selected={chat} />
      ) : shop ? null : (
        <ProfileTab />
      )}
    </Guard>
  )
  const tabBar = <TabBar tab={tab} onTab={goTab} chatOpen={wide ? null : chat} />

  // Schermo largo: colonna con tab a sinistra, chat aperta a destra.
  if (wide) {
    return (
      <div className="layout">
        <aside className="side">
          {header}
          <div className="side-body">{tabContent}</div>
          {tabBar}
        </aside>
        <main className="main">
          {/* Su schermo largo il banner sta in cima alla colonna principale: c'è spazio per il 728×90. */}
          <AdBanner className="ad-top" />
          {chat ? (
            <Guard area resetKey={chat} onBack={back}>
              <Chat key={chat} pubkey={chat} back={back} openChat={setChat} goTab={goTab} wide />
            </Guard>
          ) : (
            <div className="placeholder">
              <div className="pulse" />
              <p>{shop ? t.shop.pick : t.app.pickChat}</p>
              {!shop && <p className="muted small">{t.app.multiChat}</p>}
            </div>
          )}
        </main>
        {toastLayer}
      </div>
    )
  }

  // Telefono: tab in basso; una chat aperta occupa lo schermo (con la barra delle altre chat).
  return (
    <>
      {chat ? (
        <Guard area resetKey={chat} onBack={back}>
          <Chat key={chat} pubkey={chat} back={back} openChat={setChat} goTab={goTab} />
        </Guard>
      ) : (
        <div className="app with-tabs">
          {header}
          {tabContent}
          <BottomDock>
            <AdBanner />
            {tabBar}
          </BottomDock>
        </div>
      )}
      {toastLayer}
    </>
  )
}

/** Barra a tab: Vicini (persone in zona), Chat (richieste + non letti), Profilo. */
function TabBar({ tab, onTab, chatOpen }: { tab: Tab; onTab: (t: Tab) => void; chatOpen: string | null }) {
  const st = useSession()
  const { t } = useI18n()
  const nearby = Object.keys(st.peers).filter((pk) => !st.convs[pk]).length
  const pending = pendingElsewhere(st.convs, chatOpen)
  const shop = st.mode === 'shop'
  const items: { id: Tab; icon: React.ReactNode; label: string; badge?: number; dot?: boolean }[] = shop
    ? [
        // Negozio: schermo da bancone e chat con i clienti; niente persone in zona né profilo.
        { id: 'peers', icon: <IconNearby size={25} />, label: t.shop.tab },
        { id: 'chats', icon: <IconChat size={24} />, label: t.app.tabChats, badge: pending, dot: true },
      ]
    : [
        { id: 'peers', icon: <IconNearby size={25} />, label: t.app.tabPeers, badge: nearby, dot: false },
        { id: 'chats', icon: <IconChat size={24} />, label: t.app.tabChats, badge: pending, dot: true },
        { id: 'profile', icon: <IconPerson size={24} />, label: t.app.tabProfile },
      ]
  return (
    <nav className="tabbar" aria-label={t.app.sections}>
      {items.map((it) => (
        <button
          key={it.id}
          className={`tab ${tab === it.id ? 'on' : ''}`}
          aria-current={tab === it.id ? 'page' : undefined}
          onClick={() => onTab(it.id)}
        >
          <span className="tab-icon" aria-hidden>
            {it.icon}
            {!!it.badge && <span className={`tab-badge ${it.dot ? 'hot' : ''}`}>{it.badge}</span>}
          </span>
          <span className="tab-label">{it.label}</span>
        </button>
      ))}
    </nav>
  )
}

/**
 * Avvisi per le chat non aperte: nuovi messaggi e nuove richieste.
 * Breve vibrazione sui telefoni che la supportano.
 */
function useChatAlerts(convs: Record<string, Conv>, open: string | null) {
  const prev = useRef<Record<string, { unread: number; status: Conv['status'] }>>({})
  const [list, setList] = useState<Toast[]>([])
  const seq = useRef(0)

  useEffect(() => {
    const fresh: Toast[] = []
    for (const c of Object.values(convs)) {
      const before = prev.current[c.pubkey]
      const isNewRequest = c.status === 'incoming' && before?.status !== 'incoming'
      const hasNewMsg = c.unread > (before?.unread ?? 0)
      if (c.pubkey !== open && (isNewRequest || hasNewMsg)) {
        const text = isNewRequest
          ? c.group
            ? tr().groups.invitesYou(memberNick(c, c.group.invitedBy))
            : c.secret
              ? tr().secret.notifyReq
              : tr().app.wantsToTalk
          : c.secret
            ? tr().secret.notify
            : convPreview(c, lastMessage(c))
        fresh.push({ id: ++seq.current, pubkey: c.pubkey, nick: c.profile.nick, text })
      }
    }
    prev.current = Object.fromEntries(Object.values(convs).map((c) => [c.pubkey, { unread: c.unread, status: c.status }]))
    if (!fresh.length) return
    setList((l) => [...l.filter((t) => !fresh.some((f) => f.pubkey === t.pubkey)), ...fresh].slice(-3))
    try {
      navigator.vibrate?.(60)
    } catch {
      /* non supportato */
    }
    const ids = fresh.map((t) => t.id)
    const timer = setTimeout(() => setList((l) => l.filter((t) => !ids.includes(t.id))), 5000)
    return () => clearTimeout(timer)
  }, [convs, open])

  // Aprendo una chat spariscono i suoi avvisi.
  useEffect(() => {
    if (open) setList((l) => l.filter((t) => t.pubkey !== open))
  }, [open])

  const dismissFor = (pk: string) => setList((l) => l.filter((t) => t.pubkey !== pk))
  return { list, dismissFor }
}

function Toasts({ toasts, onOpen }: { toasts: Toast[]; onOpen: (pk: string) => void }) {
  const st = useSession()
  if (!toasts.length) return null
  return (
    <div className="toasts" role="status" aria-live="polite">
      {toasts.map((t) => (
        <button key={t.id} className="toast" onClick={() => onOpen(t.pubkey)}>
          {st.convs[t.pubkey] ? <ConvBadge conv={st.convs[t.pubkey]} size={34} /> : <Badge pubkey={t.pubkey} size={34} />}
          <span className="grow">
            <b>{t.nick}</b>
            <span className="toast-text">{t.text}</span>
          </span>
        </button>
      ))}
    </div>
  )
}

function StatusPill() {
  const st = useSession()
  const { t } = useI18n()
  const [waking, setWaking] = useState(false)
  const A = t.app
  if (st.status === 'probing') return <span className="pill wait">{A.probing}</span>
  if (st.status === 'locating' && st.geoError) return <span className="pill off">{A.noLocation}</span>
  if (st.status === 'locating') return <span className="pill wait">{A.locating}</span>
  if (st.status === 'online') {
    const { net } = st
    const host = (u: string) => u.replace('wss://', '')
    const title = [
      `${A.netZone} ${st.cell}`,
      `${A.netHealthy}: ${net.healthy}/${net.checked}`,
      `${A.netPresence}: ${net.presence.map(host).join(', ')}`,
      `${A.netListen}: ${net.listen.map(host).join(', ')}`,
      `${A.netInbox}: ${net.inbox.map(host).join(', ')}`,
    ].join('\n')
    const cls = `pill ${net.presence.length && net.inbox.length ? 'ok' : 'wait'}`
    // App installata (soprattutto iPhone): un tocco "risveglia" connessioni, chat e lista in zona.
    if (isStandalone()) {
      return (
        <button
          className={`${cls} pill-btn-wake ${waking ? 'waking' : ''}`}
          title={`${A.wake}\n${title}`}
          aria-label={A.wake}
          onClick={() => {
            session.refresh()
            setWaking(true)
            setTimeout(() => setWaking(false), 1500)
          }}
        >
          {waking ? A.waking : A.online()}
        </button>
      )
    }
    return (
      <span className={cls} title={title}>
        {A.online()}
      </span>
    )
  }
  return <span className="pill off">{A.offline}</span>
}
