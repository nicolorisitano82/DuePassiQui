import { useSyncExternalStore } from 'react'
import { session, safeAlarmTitle, type Conv, type Msg } from './session'
import { tr } from '../i18n'
import { offerActive } from './biz'
import { getFollowed, markOfferSeen } from './follow'

/**
 * Notifiche LOCALI, senza alcun server: le mostra l'app stessa quando arriva qualcosa mentre è
 * in background (schermo spento, altra app in primo piano). Con l'app in primo piano bastano gli
 * avvisi interni.
 *
 * Limite: funzionano solo finché il sistema lascia l'app in vita. Quando il telefono la sospende
 * (su iPhone accade presto) non arriva più nulla dai relay, quindi niente notifiche. Per riceverle
 * ad app chiusa servirebbe il push (un server che ascolta i relay per te): qui non c'è, per scelta.
 *
 * Privacy: di base la notifica dice solo chi scrive, non cosa (lo schermo bloccato è visibile a
 * chiunque). L'anteprima del testo è una scelta esplicita nel Profilo.
 */

const PREF_KEY = 'duepassiqui.notify'
type Pref = { on: boolean; text: boolean }

function loadPref(): Pref {
  try {
    const p = JSON.parse(localStorage.getItem(PREF_KEY) ?? '{}')
    return { on: p.on === true, text: p.text === true }
  } catch {
    return { on: false, text: false }
  }
}

let pref = loadPref()
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((f) => f())

export const notifySupported = () => typeof window !== 'undefined' && 'Notification' in window

export type NotifyState = Pref & { permission: NotificationPermission | 'unsupported' }
let snapshot: NotifyState = { ...pref, permission: notifySupported() ? Notification.permission : 'unsupported' }
const refresh = () => {
  snapshot = { ...pref, permission: notifySupported() ? Notification.permission : 'unsupported' }
  emit()
}

export function useNotify(): NotifyState {
  return useSyncExternalStore(
    (f) => (listeners.add(f), () => listeners.delete(f)),
    () => snapshot,
  )
}

function savePref(p: Pref) {
  pref = p
  try {
    localStorage.setItem(PREF_KEY, JSON.stringify(p))
  } catch {
    /* ignora */
  }
  refresh()
}

/** Attiva o disattiva. Attivando chiede il permesso (serve un tocco dell'utente). */
export async function setNotifications(on: boolean) {
  if (!on) return savePref({ ...pref, on: false })
  if (!notifySupported()) return
  let perm = Notification.permission
  if (perm === 'default') {
    try {
      perm = await Notification.requestPermission()
    } catch {
      perm = 'denied'
    }
  }
  savePref({ ...pref, on: perm === 'granted' })
}

export function setNotifyText(text: boolean) {
  savePref({ ...pref, text })
}

// ---------- Apertura dalla notifica ----------

/** Richiesta di aprire una chat (dalla notifica): la ascolta l'app. */
export const OPEN_EVENT = 'duepassiqui:open'
const requestOpen = (key: string) => window.dispatchEvent(new CustomEvent(OPEN_EVENT, { detail: key }))

// Il service worker inoltra il tocco su una notifica alla finestra già aperta.
navigator.serviceWorker?.addEventListener('message', (e) => {
  const d = e.data as { type?: string; key?: string } | null
  if (d?.type === 'open' && typeof d.key === 'string') requestOpen(d.key)
})

/** App aperta da una notifica con l'app chiusa: ./?open=<chiave>. */
export function openFromUrl(): string | null {
  const key = new URLSearchParams(location.search).get('open')
  if (!key || !/^[0-9a-f]{64}$/.test(key)) return null
  history.replaceState(null, '', location.pathname)
  return key
}

// ---------- Invio ----------

async function show(title: string, body: string, key: string, tag: string, urgent = false, critical = false) {
  // Allarmi di sicurezza: partono se il browser lo permette, anche se le notifiche normali sono spente.
  if ((!pref.on && !critical) || !notifySupported() || Notification.permission !== 'granted') return
  if (document.visibilityState === 'visible') return // in primo piano bastano gli avvisi interni
  const opts = {
    body,
    tag, // una notifica per chat: le successive la sostituiscono
    renotify: true,
    requireInteraction: urgent,
    icon: './icon-192.png',
    badge: './icon-192.png',
    data: { key },
    vibrate: urgent ? [300, 200, 300, 200, 300] : [80],
  } as NotificationOptions
  try {
    const reg = await navigator.serviceWorker?.getRegistration()
    if (reg) return void (await reg.showNotification(title, opts))
    const n = new Notification(title, opts) // senza service worker (es. in sviluppo)
    n.onclick = () => {
      window.focus()
      requestOpen(key)
      n.close()
    }
  } catch {
    /* notifiche non disponibili in questo contesto */
  }
}

function preview(c: Conv, m: Msg | undefined): string {
  const T = tr()
  if (!m || m.from !== 'them') return T.notify.newMessage
  const who = c.group ? c.group.members.find((x) => x.pk === m.author)?.n : undefined
  if (!pref.text) return who ? T.notify.newMessageFrom(who) : T.notify.newMessage
  const what =
    m.kind === 'text'
      ? m.text
      : m.kind === 'loc'
        ? T.common.location
        : m.kind === 'meet'
          ? T.meet.preview(m.place)
          : m.kind === 'menu'
            ? `📋 ${m.cat.title}`
          : m.kind === 'file'
            ? `${m.count ? '📁' : '📎'} ${m.name}`
          : m.media === 'audio'
            ? T.common.voice
          : m.media === 'pdf'
            ? `📄 ${m.name ?? T.common.pdf}`
            : m.ttl
          ? T.common.timed(m.media === 'video' ? T.common.video : T.common.photo)
          : m.gif
            ? 'GIF'
            : m.media === 'video'
              ? T.common.video
              : T.common.photo
  return who ? `${who}: ${what}` : what
}

let started = false

/** Da chiamare una volta all'avvio: osserva chat, chiamate e chiamate di gruppo. */
export function startNotifications() {
  if (started) return
  started = true
  document.addEventListener('visibilitychange', refresh)

  let prev: Record<string, { unread: number; status: Conv['status'] }> = {}
  session.subscribe(() => {
    const convs = session.getState().convs
    for (const c of Object.values(convs)) {
      const before = prev[c.pubkey]
      // (le richieste già in attesa ritrovate riprendendo la sessione non suonano di nuovo)
      if (c.status === 'incoming' && before?.status !== 'incoming' && Date.now() - c.updatedAt < 15_000) {
        const T = tr()
        const body = c.group
          ? T.groups.invitesYou(c.group.members.find((m) => m.pk === c.group?.invitedBy)?.n ?? '—')
          : c.secret
            ? T.secret.notifyReq
            : T.app.wantsToTalk
        void show(c.profile.nick, body, c.pubkey, c.pubkey)
      } else if (before && c.unread > before.unread) {
        // Chat segreta: il contenuto non va mai nelle notifiche (restano nel sistema e sulla schermata di blocco).
        void show(c.secret ? tr().secret.title : c.profile.nick, c.secret ? tr().secret.notify : preview(c, c.messages.at(-1)), c.pubkey, c.pubkey)
      }
    }
    prev = Object.fromEntries(Object.values(convs).map((c) => [c.pubkey, { unread: c.unread, status: c.status }]))
  })

  // Attività seguite: offerta lampo nuova mentre sono in zona (una volta per offerta).
  session.subscribe(() => {
    const followed = getFollowed()
    for (const b of Object.values(session.getState().biz)) {
      if (!followed[b.pubkey] || !offerActive(b) || !markOfferSeen(b.pubkey, b.offer)) continue
      void show(b.name, tr().biz.offerNotify(b.offer.text), b.pubkey, `biz-${b.pubkey}`)
    }
  })

  // Appuntamento sicuro: allarme al contatto fidato (anche ad app in background) e promemoria a chi esce.
  const safeSeen = new Set<string>()
  session.subscribe(() => {
    const S = tr().safe
    for (const c of Object.values(session.getState().convs)) {
      const s = c.safe
      if (!s) continue
      const key = `${c.pubkey}:${s.startedAt}:${s.status}:${s.why ?? ''}:${s.reminded ? 1 : 0}:${s.asked ?? 0}`
      if (safeSeen.has(key)) continue
      safeSeen.add(key)
      if (s.role === 'guard' && (s.status === 'sos' || s.status === 'late')) {
        void show(safeAlarmTitle(c.profile.nick, s), S.alertHint, c.pubkey, `safe-${c.pubkey}`, true, true)
      } else if (s.role === 'me' && s.status === 'active' && s.asked) {
        void show(tr().home.stillTitle, tr().home.stillText, c.pubkey, `safe-${c.pubkey}`, true, true)
      } else if (s.role === 'me' && s.status === 'active' && s.reminded) {
        void show(S.title, S.remind, c.pubkey, `safe-${c.pubkey}`, true)
      }
    }
    // Appuntamento con un contatto via link: stesso promemoria.
    const l = session.getState().safeLink
    if (l?.safe.status === 'active' && l.safe.asked) {
      const key = `link-ask:${l.safe.asked}`
      if (!safeSeen.has(key)) {
        safeSeen.add(key)
        void show(tr().home.stillTitle, tr().home.stillText, '', 'safe-link', true, true)
      }
    } else if (l?.safe.status === 'active' && l.safe.reminded) {
      const key = `link:${l.safe.startedAt}:${l.safe.until}`
      if (!safeSeen.has(key)) {
        safeSeen.add(key)
        void show(S.title, S.remind, '', 'safe-link', true)
      }
    }
  })

  let ringing: string | null = null
  session.calls.subscribe(() => {
    const call = session.calls.getState()
    if (call?.phase === 'incoming' && ringing !== call.cid) {
      ringing = call.cid
      const T = tr()
      const nick = session.getState().convs[call.peer]?.profile.nick ?? '—'
      void show(nick, call.video ? T.call.incomingVideo : T.call.incomingVoice, call.peer, `call-${call.peer}`, true)
    }
  })

  let groupRinging: string | null = null
  session.groupCalls.subscribe(() => {
    const call = session.groupCalls.getState()
    if (call?.phase === 'ringing' && groupRinging !== call.cid) {
      groupRinging = call.cid
      const c = session.getState().convs[call.gid]
      if (!c) return
      const who = c.group?.members.find((m) => m.pk === call.startedBy)?.n ?? '—'
      void show(c.profile.nick, tr().gcall.ringing(who), call.gid, `call-${call.gid}`, true)
    }
  })
}
