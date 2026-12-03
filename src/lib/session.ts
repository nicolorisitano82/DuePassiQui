import { SimplePool } from 'nostr-tools/pool'
import { finalizeEvent, generateSecretKey, getPublicKey, type NostrEvent } from 'nostr-tools/pure'
import { minePow } from 'nostr-tools/nip13'
import * as nip17 from 'nostr-tools/nip17'
import {
  ACK_TIMEOUT_MS,
  APP_TAG,
  BLOB_DELETE_AFTER_MS,
  INBOX_POOL,
  KIND_PRESENCE,
  LOCATION_SHARE_TTL_MS,
  MAX_GROUP_MEMBERS,
  MAX_PENDING_REQUESTS,
  MAX_SEND_ATTEMPTS,
  PEER_TTL_MS,
  POW_DIFFICULTY,
  PRESENCE_INTERVAL_MS,
  PRESENCE_POOL,
  PUBLIC_STUN,
  RELAY_AREA_PRECISION,
  MAX_NICK,
  DEFAULT_RADIUS_KM,
  listenPrecision,
  RELAYS_PER_ROLE,
  RESUME_AFTER_HIDDEN_MS,
} from './config'
import { deleteUploaded, downloadDecrypt, isAllowedBlobUrl, uploadEncrypted, type Uploaded } from './blossom'
import { areaOf, cellDistanceKm, cellOf, preciseFix, watchFix, type Fix } from './geo'
import { compressPhoto, prepareGif, preparePhoto } from './image'
import { prepareVideo, probeVideo } from './video'
import {
  cleanGroupName,
  cleanProfile,
  decodePayload,
  encodePayload,
  leaveContent,
  parsePresence,
  presenceContent,
  isRadius,
  isValidNick,
  isVideoMime,
  GIF_MIME,
  type ContentPayload,
  type GroupMember,
  type GroupPayload,
  type Radius,
  type ViewTimer,
  type Payload,
  type Presence,
  type Profile,
} from './protocol'
import { probeRelays, rankRelays } from './relays'
import { Calls } from './calls'
import { GroupCalls } from './groupCalls'
import { clearSession, fromHex, loadSession, saveSession, savedChatCount } from './store'
import { tr } from '../i18n'

// ---------- Stato ----------

export type Delivery = 'sending' | 'sent' | 'delivered' | 'failed'
type From = 'me' | 'them'
type Base = { id: string; at: number; author?: string } // author: chi ha scritto (solo nei gruppi)

export type Msg =
  | (Base & { from: From; kind: 'text'; text: string; delivery?: Delivery })
  | (Base & { from: From; kind: 'loc'; lat: number; lon: number; acc: number; exp: number; delivery?: Delivery })
  | (Base & {
      from: From
      kind: 'media'
      media: 'image' | 'video'
      state: 'loading' | 'ready' | 'failed'
      url?: string // object URL o data URL (assente per i contenuti a tempo già visti)
      progress?: number // 0..1 durante lo scaricamento
      note?: string
      ttl?: ViewTimer // secondi di visibilità dopo l'apertura
      gif?: boolean // GIF animata
      duration?: number // video: durata in secondi
      viewingUntil?: number // contenuto a tempo aperto: scade a questo istante
      opened?: boolean // chi riceve: contenuto a tempo già visto e distrutto
      seen?: boolean // chi invia: l'altra persona ha aperto il contenuto a tempo
      delivery?: Delivery
    })
  | (Base & { from: 'system'; kind: 'text'; text: string })

export type ConvStatus = 'outgoing' | 'incoming' | 'active' | 'declined' | 'closed'

/**
 * Gruppo: l'elenco dei membri (me compreso), nell'ordine di ingresso. `admin` lo aggiorna e lo
 * invia a tutti con una versione crescente `v`. `invited`: inviti in attesa (solo per l'admin).
 */
export type GroupInfo = {
  admin: string
  v: number
  members: GroupMember[]
  invited: GroupMember[]
  invitedBy?: string
}

export type Conv = {
  /** Chiave della conversazione: la chiave dell'altra persona, o l'id del gruppo. */
  pubkey: string
  group?: GroupInfo
  status: ConvStatus
  profile: Profile
  messages: Msg[]
  unread: number
  updatedAt: number
}

export type Status = 'idle' | 'probing' | 'locating' | 'online' | 'error'

export type Net = {
  checked: number // relay verificati
  healthy: number // relay funzionanti
  presence: string[] // dove pubblichi la tua presenza
  listen: string[] // dove ascolti le presenze della tua zona
  inbox: string[] // dove ricevi i messaggi privati
}

export type State = {
  status: Status
  error: string | null
  profile: Profile
  extraRelays: string[]
  net: Net
  cell: string | null
  peers: Record<string, Presence>
  convs: Record<string, Conv>
  blocked: string[]
  remember: boolean // salva chiave e chat nel browser per riprenderle dopo la chiusura
  radius: Radius // distanza scelta (km); visibilità reciproca entro il minimo tra le due scelte
  geoError: string | null // posizione non disponibile: niente presenza in zona, ma le chat funzionano
  /**
   * Suffisso aggiunto in automatico al nickname (solo per questa sessione) se in zona c'è già
   * qualcuno con lo stesso nickname. Es. "Alba" → "Alba-k3x9q".
   */
  nickSuffix: string | null
  nickClash: string | null // il nickname che era già usato (per avvisare)
  savedChats: number // chat salvate in attesa di essere riprese (schermata iniziale)
}

const EMPTY_NET: Net = { checked: 0, healthy: 0, presence: [], listen: [], inbox: [] }
const PREFS_KEY = 'duepassiqui.prefs'

type Prefs = { profile: Profile; extraRelays: string[]; remember: boolean; radius: Radius }

function loadPrefs(): Prefs {
  try {
    const raw = localStorage.getItem(PREFS_KEY) ?? localStorage.getItem('locate.prefs.v2') // vecchio nome dell'app
    if (raw) {
      const p = JSON.parse(raw)
      return {
        profile: cleanProfile({
          nick: p.profile?.nick ?? '',
          description: p.profile?.description ?? '',
          tags: p.profile?.tags ?? [],
        }),
        extraRelays: Array.isArray(p.extraRelays) ? p.extraRelays : [],
        remember: p.remember !== false,
        radius: isRadius(p.radius) ? p.radius : DEFAULT_RADIUS_KM,
      }
    }
  } catch {
    /* storage non disponibile: si usano i default */
  }
  return { profile: { nick: '', description: '', tags: [] }, extraRelays: [], remember: true, radius: DEFAULT_RADIUS_KM }
}

function savePrefs(p: Prefs) {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(p))
  } catch {
    /* ignora */
  }
}

/**
 * Una sola scheda attiva per volta (Web Locks): due schede che riprendono la stessa identità
 * salvata si sovrascriverebbero a vicenda. Il blocco si libera da solo chiudendo la scheda.
 * Ritorna la funzione per rilasciarlo, o null se un'altra scheda lo tiene già.
 */
function acquireTabLock(): Promise<(() => void) | null> {
  if (!('locks' in navigator)) return Promise.resolve(() => {})
  return new Promise((resolve) => {
    navigator.locks
      .request('duepassiqui-active', { ifAvailable: true }, (lock) => {
        if (!lock) return resolve(null)
        return new Promise<void>((release) => resolve(() => release()))
      })
      .catch(() => resolve(() => {}))
  })
}

/** 5 caratteri casuali, senza quelli che si confondono (0/o, 1/l/i). */
const SUFFIX_CHARS = 'abcdefghjkmnpqrstuvwxyz23456789'
const randomSuffix = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(5)), (b) => SUFFIX_CHARS[b % SUFFIX_CHARS.length]).join('')

const randomHex = (bytes: number) =>
  Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (b) => b.toString(16).padStart(2, '0')).join('')

let msgCounter = 0
const localId = () => `l${Date.now()}-${msgCounter++}`
const uniq = (xs: string[]) => [...new Set(xs)]
const isGroupPayload = (p: Payload): p is GroupPayload => p.t.startsWith('g-') || p.t.startsWith('gc-')

type Outgoing = {
  pubkey: string
  payload: ContentPayload
  attempts: number
  timer?: ReturnType<typeof setTimeout>
}

/** Contenuto di gruppo in consegna: `pending` = membri che non hanno ancora confermato. */
type GroupOutgoing = {
  gid: string
  payload: ContentPayload
  pending: Set<string>
  acked: number
  attempts: number
  timer?: ReturnType<typeof setTimeout>
}

// ---------- Sessione ----------

/**
 * Una sessione = una attivazione. Ogni attivazione usa una coppia di chiavi nuova,
 * distrutta alla disattivazione: niente tracciamento tra sessioni diverse.
 *
 * Relay in due ruoli disgiunti:
 *  - presenza: scelti dall'area (geohash a 4 caratteri) → tutti nella stessa città usano gli stessi;
 *  - inbox: scelti dalla chiave del destinatario → chi scrive sa dove consegnare senza chiedere.
 * Chi vede la tua zona non vede con chi parli, e viceversa.
 */
class Session {
  private state: State
  private listeners = new Set<() => void>()

  private sk: Uint8Array | null = null
  private pk: string | null = null
  private pool: SimplePool | null = null
  private healthy = new Set<string>()
  private stopGeo: (() => void) | null = null
  private presenceSub: { close: () => void } | null = null
  private inboxSub: { close: () => void } | null = null
  private timers: number[] = []
  private seen = new Set<string>()
  private lastPresenceAt = 0
  private leftAt = new Map<string, number>()
  private inboxOf = new Map<string, string[]>()
  private declaredInbox = new Map<string, string[]>()
  private outbox = new Map<string, Outgoing>()
  private gOutbox = new Map<string, GroupOutgoing>()
  /** File caricati; `waiting`: nei gruppi, chi non l'ha ancora scaricato. */
  private uploads = new Map<
    string,
    { pubkey: string; up: Uploaded; expiresAt: number; timer: ReturnType<typeof setTimeout>; waiting?: Set<string> }
  >()
  private objectUrls: string[] = []
  private viewTimers = new Map<string, ReturnType<typeof setTimeout>>()
  private hiddenAt = 0
  private stunServers: string[] = PUBLIC_STUN

  /** Chiamate dirette: i messaggi di segnalazione passano dalla chat cifrata. */
  readonly calls = new Calls(
    (to, p) => this.send(to, p),
    () => this.stunServers,
  )

  /** Chiamate di gruppo (solo audio): ogni coppia di partecipanti collegata direttamente. */
  readonly groupCalls = new GroupCalls({
    send: (to, p) => this.send(to, p),
    me: () => this.pk,
    members: (gid) => {
      const c = this.state.convs[gid]
      return c?.group && c.status === 'active' ? this.otherMembers(c) : []
    },
    stunList: () => this.stunServers,
    busy: () => this.calls.busy,
  })

  /** La mia chiave temporanea (per l'avatar nelle animazioni). */
  get me(): string | null {
    return this.pk
  }

  /** Server STUN da config.json (es. uno proprio); vuoto = lista pubblica predefinita. */
  setStunServers(list: string[]) {
    this.stunServers = list.length ? list : PUBLIC_STUN
  }
  private releaseLock: (() => void) | null = null
  private epoch = 0 // invalida le operazioni asincrone di una sessione già chiusa

  constructor() {
    const prefs = loadPrefs()
    this.state = {
      status: 'idle',
      error: null,
      profile: prefs.profile,
      extraRelays: prefs.extraRelays,
      net: EMPTY_NET,
      cell: null,
      peers: {},
      convs: {},
      blocked: [],
      remember: prefs.remember,
      radius: prefs.radius,
      geoError: null,
      nickSuffix: null,
      nickClash: null,
      savedChats: prefs.remember ? savedChatCount() : 0,
    }
  }

  // --- store minimale per React (useSyncExternalStore) ---
  subscribe = (fn: () => void) => {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }
  getState = () => this.state
  private set(patch: Partial<State>) {
    this.state = { ...this.state, ...patch }
    this.listeners.forEach((fn) => fn())
    if (patch.convs || patch.blocked) this.scheduleSave()
  }

  // --- persistenza ---
  private saveTimer: ReturnType<typeof setTimeout> | undefined

  private scheduleSave() {
    if (!this.state.remember || !this.sk) return
    clearTimeout(this.saveTimer)
    this.saveTimer = setTimeout(() => this.saveNow(), 400)
  }

  private saveNow() {
    clearTimeout(this.saveTimer)
    if (!this.state.remember || !this.sk) return
    saveSession({
      sk: this.sk,
      convs: this.state.convs,
      blocked: this.state.blocked,
      seen: this.seen,
      outbox: [...this.outbox].map(([mid, o]) => ({ mid, pubkey: o.pubkey, payload: o.payload })),
      goutbox: [...this.gOutbox].map(([mid, o]) => ({ mid, gid: o.gid, payload: o.payload, pending: [...o.pending] })),
      uploads: [...this.uploads].map(([mid, u]) => ({
        mid, pubkey: u.pubkey, up: u.up, expiresAt: u.expiresAt,
      })),
    })
  }

  /** Attiva/disattiva il salvataggio delle chat su questo dispositivo. */
  setRemember(remember: boolean) {
    this.set({ remember })
    savePrefs(this.prefs())
    if (remember) this.saveNow()
    else {
      clearSession()
      this.set({ savedChats: 0 })
    }
  }

  /** Sessione salvata da riprendere (chiave + chat). */
  hasSaved() {
    return this.state.remember && loadSession() !== null
  }

  // --- impostazioni ---
  private prefs(): Prefs {
    const { profile, extraRelays, remember, radius } = this.state
    return { profile, extraRelays, remember, radius }
  }

  /**
   * Cambia la distanza. Da attivi: nuove celle e relay da ascoltare, nuovo annuncio subito,
   * via dalla lista chi ora è fuori distanza.
   */
  async setRadius(radius: Radius) {
    if (!isRadius(radius) || radius === this.state.radius) return
    this.set({ radius })
    savePrefs(this.prefs())
    const cell = this.state.cell
    if (!this.pool || !cell) return
    const epoch = this.epoch
    const { presence, listen } = await this.presenceRelaysFor(cell)
    if (epoch !== this.epoch) return
    const peers = Object.fromEntries(Object.entries(this.state.peers).filter(([, p]) => this.inRange(p)))
    this.set({ peers, net: { ...this.state.net, presence, listen } })
    this.subscribePresence()
    this.publishPresence()
  }

  /** Nickname mostrato agli altri: quello scelto, più l'eventuale suffisso di questa sessione. */
  myNick(): string {
    const base = this.state.profile.nick
    const sfx = this.state.nickSuffix
    return sfx ? `${base.slice(0, MAX_NICK - sfx.length - 1)}-${sfx}` : base
  }

  private publicProfile(): Profile {
    return { ...this.state.profile, nick: this.myNick() }
  }

  /**
   * Stesso nickname di qualcuno in zona (senza distinzione maiuscole/minuscole): uno dei due
   * aggiunge un suffisso casuale di 5 caratteri. Per non farlo entrambi, decide l'ordine delle
   * chiavi temporanee: cambia chi ha la chiave "maggiore". Vale solo per questa sessione.
   */
  private checkNickClash(p: Presence) {
    if (!this.pk || p.nick.toLowerCase() !== this.myNick().toLowerCase()) return
    if (this.pk < p.pubkey) return // tocca all'altra persona cambiare
    const clash = this.myNick()
    this.set({ nickSuffix: randomSuffix(), nickClash: clash })
    this.publishPresence()
  }

  /** Visibilità reciproca: entro la distanza minore tra la mia scelta e la sua. */
  private inRange(p: Presence): boolean {
    if (!this.state.cell) return false
    return cellDistanceKm(this.state.cell, p.cell) <= Math.min(this.state.radius, p.radius)
  }

  setProfile(p: Profile) {
    const profile = cleanProfile(p)
    this.set({ profile })
    savePrefs(this.prefs())
  }

  /**
   * Modifica del profilo mentre si è attivi: nuovo annuncio subito, così chi è in zona vede
   * il cambiamento senza aspettare il prossimo giro. Le chat già aperte mantengono il profilo
   * ricevuto con la richiesta.
   */
  updateProfile(p: Profile): string | null {
    const profile = cleanProfile(p)
    if (!isValidNick(profile.nick)) return tr().err.nickShort
    if (!profile.description) return tr().err.descEmpty
    this.setProfile(profile)
    this.set({ nickSuffix: null, nickClash: null }) // nuovo nickname: si ricontrolla da capo
    this.publishPresence()
    return null
  }

  /** Relay aggiuntivi (es. relay di comunità): usati sempre, in tutti i ruoli. */
  setExtraRelays(relays: string[]) {
    const list = uniq(relays.map((r) => r.trim()).filter((r) => /^wss:\/\/[^\s]+$/.test(r)))
    this.set({ extraRelays: list })
    savePrefs(this.prefs())
  }

  // --- ciclo di vita ---
  async activate() {
    if (this.state.status !== 'idle' && this.state.status !== 'error') return
    if (!isValidNick(this.state.profile.nick)) {
      this.set({ status: 'error', error: tr().err.needNick })
      return
    }
    if (!this.state.profile.description) {
      this.set({ status: 'error', error: tr().err.needDesc })
      return
    }
    const epoch = ++this.epoch
    this.set({ status: 'probing', error: null })
    const release = await acquireTabLock()
    if (epoch !== this.epoch) return release?.()
    if (!release) {
      this.set({ status: 'error', error: tr().err.otherTab })
      return
    }
    this.releaseLock = release
    // Sessione salvata (browser chiuso senza disattivarsi): stessa chiave, stesse chat.
    const saved = this.state.remember ? loadSession() : null
    this.sk = saved ? fromHex(saved.sk) : generateSecretKey()
    this.pk = getPublicKey(this.sk)
    this.pool = new SimplePool({ enablePing: true, enableReconnect: true })
    this.seen = new Set(saved?.seen ?? [])
    this.leftAt.clear()
    this.inboxOf.clear()
    this.set({
      status: 'probing', error: null, geoError: null, peers: {}, cell: null, net: EMPTY_NET, savedChats: 0,
      nickSuffix: null, nickClash: null,
      convs: saved?.convs ?? {}, blocked: saved?.blocked ?? [],
    })

    // 1. Verifica dei relay: chi non inoltra/conserva gli eventi viene saltato da tutti allo stesso modo.
    this.healthy = await probeRelays(this.pool, PRESENCE_POOL, INBOX_POOL)
    if (epoch !== this.epoch) return
    const okPresence = PRESENCE_POOL.filter((u) => this.healthy.has(u)).length
    const okInbox = INBOX_POOL.filter((u) => this.healthy.has(u)).length
    if ((okPresence === 0 || okInbox === 0) && this.state.extraRelays.length === 0) {
      this.set({ status: 'error', error: tr().err.noRelays })
      this.teardown()
      return
    }

    // 2. Inbox: dove gli altri mi scriveranno (deciso dalla mia chiave).
    const inbox = await this.inboxRelaysFor(this.pk)
    if (epoch !== this.epoch) return
    this.set({
      status: 'locating',
      net: { ...this.state.net, checked: PRESENCE_POOL.length + INBOX_POOL.length, healthy: this.healthy.size, inbox },
    })
    this.subscribeInbox()
    if (saved) this.restorePending(saved)
    this.saveNow()

    // 3. Posizione → zona → relay di presenza. Senza posizione le chat continuano a funzionare.
    this.startGeo(epoch)

    window.addEventListener('pagehide', this.onPageHide)
    document.addEventListener('visibilitychange', this.onVisibility)
    window.addEventListener('online', this.resume)

    this.timers.push(
      window.setInterval(() => this.publishPresence(), PRESENCE_INTERVAL_MS),
      window.setInterval(() => this.prunePeers(), 5_000),
    )
  }

  private startGeo(epoch: number) {
    this.stopGeo?.()
    this.stopGeo = watchFix(
      (fix) => void this.onFix(fix, epoch),
      (err) => {
        if (epoch === this.epoch) this.set({ geoError: err })
      },
    )
  }

  /** Nuovo tentativo di leggere la posizione (dopo aver concesso il permesso). */
  retryLocation() {
    if (!this.pool) return
    this.set({ geoError: null })
    this.startGeo(this.epoch)
  }

  /** Dopo la ripresa: reinvia i messaggi non confermati e cancella i file scaduti dal server. */
  private restorePending(saved: NonNullable<ReturnType<typeof loadSession>>) {
    for (const o of saved.outbox) {
      if (this.state.convs[o.pubkey]?.status !== 'active') continue
      this.outbox.set(o.mid, { pubkey: o.pubkey, payload: o.payload, attempts: 0 })
      void this.attempt(o.mid)
    }
    for (const o of saved.goutbox) {
      if (this.state.convs[o.gid]?.status !== 'active') continue
      this.gOutbox.set(o.mid, { gid: o.gid, payload: o.payload, pending: new Set(o.pending), acked: 0, attempts: 0 })
      void this.gAttempt(o.mid)
    }
    for (const u of saved.uploads) {
      const left = u.expiresAt - Date.now()
      this.uploads.set(u.mid, {
        pubkey: u.pubkey, up: u.up, expiresAt: u.expiresAt,
        timer: setTimeout(() => void this.deleteUpload(u.mid), Math.max(0, left)),
      })
    }
  }

  async deactivate() {
    this.calls.hangup()
    this.groupCalls.leave()
    const active = Object.values(this.state.convs).filter((c) => c.status === 'active')
    await Promise.race([
      Promise.allSettled([
        ...active.filter((c) => !c.group).map((c) => this.send(c.pubkey, { t: 'bye' })),
        ...active.filter((c) => c.group).flatMap((c) => this.toMembers(c, { t: 'g-leave', gid: c.pubkey })),
        ...this.publishPresence(true),
        ...this.deleteAllUploads(),
      ]),
      new Promise((r) => setTimeout(r, 2000)),
    ])
    clearSession() // "Disattiva" cancella tutto: chiave, chat, file in sospeso
    this.teardown()
    this.set({
      status: 'idle', error: null, peers: {}, convs: {}, blocked: [], cell: null, net: EMPTY_NET, savedChats: 0,
      nickSuffix: null, nickClash: null,
    })
  }

  private teardown() {
    this.epoch++
    this.releaseLock?.()
    this.releaseLock = null
    window.removeEventListener('pagehide', this.onPageHide)
    document.removeEventListener('visibilitychange', this.onVisibility)
    window.removeEventListener('online', this.resume)
    this.outbox.forEach((o) => clearTimeout(o.timer))
    this.outbox.clear()
    this.gOutbox.forEach((o) => clearTimeout(o.timer))
    this.gOutbox.clear()
    this.uploads.forEach((u) => clearTimeout(u.timer))
    this.uploads.clear()
    this.viewTimers.forEach((t) => clearTimeout(t))
    this.viewTimers.clear()
    this.objectUrls.forEach((u) => URL.revokeObjectURL(u))
    this.objectUrls = []
    this.stopGeo?.()
    this.stopGeo = null
    this.presenceSub?.close()
    this.presenceSub = null
    this.inboxSub?.close()
    this.inboxSub = null
    this.timers.forEach((t) => clearInterval(t))
    this.timers = []
    this.pool?.destroy()
    this.pool = null
    this.sk?.fill(0) // distrugge la chiave in memoria
    this.sk = null
    this.pk = null
  }

  /**
   * Chiusura scheda / ricarica (tentativo, il browser può non attendere).
   * Si sparisce sempre dalla zona. Con "Ricorda le chat" le chat restano aperte per la ripresa;
   * senza, si chiudono come con "Disattiva".
   */
  private onPageHide = () => {
    this.publishPresence(true)
    if (this.state.remember) {
      this.saveNow()
      return
    }
    this.deleteAllUploads()
    for (const c of Object.values(this.state.convs)) {
      if (c.status !== 'active') continue
      if (c.group) this.toMembers(c, { t: 'g-leave', gid: c.pubkey })
      else void this.send(c.pubkey, { t: 'bye' })
    }
  }

  /** Ritorno in primo piano dopo un po': i socket potrebbero essere morti, si riparte. */
  private onVisibility = () => {
    if (document.visibilityState === 'hidden') this.hiddenAt = Date.now()
    else if (this.hiddenAt && Date.now() - this.hiddenAt > RESUME_AFTER_HIDDEN_MS) this.resume()
  }

  private resume = () => {
    if (!this.pool || !this.pk) return
    this.subscribeInbox()
    if (this.state.cell) {
      this.subscribePresence()
      this.publishPresence()
    }
  }

  // --- relay ---
  /**
   * Relay "per chiave": i primi funzionanti secondo la mia verifica, più i primi della classifica
   * teorica (uguale per tutti). Il margine evita che due persone, con esiti di verifica diversi
   * (rete instabile per qualche secondo), finiscano su relay diversi e non si sentano.
   */
  private async keyRelays(key: string, pool: string[]): Promise<string[]> {
    const ranked = await rankRelays(key, pool)
    const healthyTop = ranked.filter((u) => this.healthy.has(u)).slice(0, RELAYS_PER_ROLE)
    const blindTop = ranked.slice(0, RELAYS_PER_ROLE)
    return uniq([...healthyTop, ...blindTop])
  }

  /**
   * Dove consegnare i messaggi a `pubkey`: i relay che quella persona dichiara di ascoltare
   * (nell'annuncio o nella richiesta di chat, solo relay della lista ufficiale), più quelli calcolati.
   */
  private async inboxRelaysFor(pubkey: string): Promise<string[]> {
    const cached = this.inboxOf.get(pubkey)
    if (cached) return cached
    const declared = this.declaredInbox.get(pubkey) ?? []
    const list = uniq([...declared, ...(await this.keyRelays(pubkey, INBOX_POOL)), ...this.state.extraRelays])
    this.inboxOf.set(pubkey, list)
    return list
  }

  /** Relay dichiarati da un'altra persona: aggiornano dove le scrivo. */
  private noteInbox(pubkey: string, inbox: string[]) {
    if (!inbox.length) return
    const prev = this.declaredInbox.get(pubkey)
    if (prev && prev.join() === inbox.join()) return
    this.declaredInbox.set(pubkey, inbox)
    this.inboxOf.delete(pubkey)
  }

  private async presenceRelaysFor(cell: string): Promise<{ presence: string[]; listen: string[] }> {
    const area = (c: string) => c.slice(0, RELAY_AREA_PRECISION)
    const extra = this.state.extraRelays
    const presence = uniq([...(await this.keyRelays(area(cell), PRESENCE_POOL)), ...extra])
    // Le 9 celle ascoltate possono cadere in aree diverse (bordo città): si ascoltano i relay di tutte.
    const areas = uniq(areaOf(cell, this.state.radius, listenPrecision(this.state.radius)).map(area))
    const lists = await Promise.all(areas.map((a) => this.keyRelays(a, PRESENCE_POOL)))
    const listen = uniq([...lists.flat(), ...extra])
    return { presence, listen }
  }

  // --- posizione / presenza ---
  private async onFix(fix: Fix, epoch: number) {
    const cell = cellOf(fix)
    if (cell === this.state.cell) return
    const { presence, listen } = await this.presenceRelaysFor(cell)
    if (epoch !== this.epoch) return
    this.set({ cell, status: 'online', geoError: null, net: { ...this.state.net, presence, listen } })
    this.subscribePresence()
    this.publishPresence()
  }

  private subscribePresence() {
    if (!this.pool || !this.state.cell) return
    this.presenceSub?.close()
    this.presenceSub = this.pool.subscribe(
      this.state.net.listen,
      {
        kinds: [KIND_PRESENCE],
        '#g': areaOf(this.state.cell, this.state.radius, listenPrecision(this.state.radius)),
        '#t': [APP_TAG],
      },
      { onevent: (ev) => this.onPresence(ev) },
    )
  }

  private publishPresence(leave = false): Promise<string>[] {
    if (!this.pool || !this.sk || !this.pk || !this.state.cell) return []
    this.lastPresenceAt = Date.now()
    const now = Math.floor(Date.now() / 1000)
    const mined = minePow(
      {
        kind: KIND_PRESENCE,
        pubkey: this.pk,
        created_at: now,
        tags: [
          ['g', this.state.cell], // zona ~1 km: per chi cerca entro 1-2 km
          ['g', this.state.cell.slice(0, 5)], // zona ~5 km: per chi cerca entro 5-10 km
          ['g', this.state.cell.slice(0, 4)], // zona ~20-40 km: per chi cerca entro 20 km
          ['t', APP_TAG],
          ['expiration', String(now + Math.ceil(PEER_TTL_MS / 1000))],
        ],
        content: leave ? leaveContent() : presenceContent(this.publicProfile(), this.state.radius, this.state.net.inbox.filter((u) => INBOX_POOL.includes(u))),
      },
      POW_DIFFICULTY,
    )
    const ev = finalizeEvent(
      { kind: mined.kind, created_at: mined.created_at, tags: mined.tags, content: mined.content },
      this.sk,
    )
    const pubs = this.pool.publish(this.state.net.presence, ev)
    pubs.forEach((p) => p.catch(() => {}))
    return pubs
  }

  private onPresence(ev: NostrEvent) {
    if (ev.pubkey === this.pk || this.state.blocked.includes(ev.pubkey)) return
    const p = parsePresence(ev, Math.floor(Date.now() / 1000))
    if (!p) return
    if ('gone' in p) {
      if ((this.leftAt.get(p.pubkey) ?? 0) >= p.at) return
      this.leftAt.set(p.pubkey, p.at)
      if (this.state.peers[p.pubkey]) {
        const peers = { ...this.state.peers }
        delete peers[p.pubkey]
        this.set({ peers })
      }
      return
    }
    if ((this.leftAt.get(p.pubkey) ?? 0) >= p.at) return // annuncio ripetuto dopo l'uscita
    const prev = this.state.peers[p.pubkey]
    if (!this.inRange(p)) {
      // Fuori distanza (per me o per lei/lui): non compare, e sparisce se c'era.
      if (prev) {
        const peers = { ...this.state.peers }
        delete peers[p.pubkey]
        this.set({ peers })
      }
      return
    }
    if (prev && prev.at > p.at) return // a parità di secondo si accetta: può essere un cambio di nickname o profilo
    if (prev && prev.at === p.at && JSON.stringify(prev) === JSON.stringify(p)) return // stesso annuncio da più relay
    this.noteInbox(p.pubkey, p.inbox)
    this.set({ peers: { ...this.state.peers, [p.pubkey]: p } })
    // Solo per chi rinnova l'annuncio (è attivo): un annuncio vecchio ripetuto da un relay
    // ("fantasma" di una sessione chiusa) non deve far cambiare nickname.
    if (prev && p.at > prev.at) this.checkNickClash(p)
    // Nuovo arrivato: ci annunciamo subito, così ci vede senza aspettare il prossimo giro.
    if (!prev && Date.now() - this.lastPresenceAt > 3_000) this.publishPresence()
  }

  private prunePeers() {
    const now = Date.now()
    const peers = Object.fromEntries(
      // Annuncio scaduto, oppure fuori distanza dopo uno spostamento.
      Object.entries(this.state.peers).filter(([, p]) => now - p.at < PEER_TTL_MS && this.inRange(p)),
    )
    if (Object.keys(peers).length !== Object.keys(this.state.peers).length) this.set({ peers })
  }

  // --- messaggi privati: ricezione ---
  private subscribeInbox() {
    if (!this.pool || !this.pk) return
    this.inboxSub?.close()
    // La chiave è nuova a ogni sessione: tutto ciò che arriva a questo pubkey è per noi.
    this.inboxSub = this.pool.subscribe(
      this.state.net.inbox,
      { kinds: [1059], '#p': [this.pk] },
      { onevent: (ev) => this.onWrap(ev) },
    )
  }

  private onWrap(wrap: NostrEvent) {
    if (!this.sk || this.seen.has(wrap.id)) return
    this.seen.add(wrap.id)
    let rumor
    try {
      rumor = nip17.unwrapEvent(wrap, this.sk) // verifica anche che il mittente non sia falsificato
    } catch {
      return
    }
    if (rumor.kind !== 14 || this.seen.has(rumor.id)) return
    this.seen.add(rumor.id)
    const from = rumor.pubkey
    if (from === this.pk || this.state.blocked.includes(from)) return
    const payload = decodePayload(rumor.content)
    if (payload) this.onPayload(from, payload)
  }

  private onPayload(from: string, p: Payload) {
    if (isGroupPayload(p)) return this.onGroupPayload(from, p)
    const conv = this.state.convs[from]
    if (conv?.group) return // una chiave di gruppo non è una persona
    const at = Date.now()

    if (p.t === 'req') {
      this.noteInbox(from, p.ib)
      if (conv?.status === 'outgoing') {
        // Interesse reciproco: si apre subito.
        this.updateConv(from, { status: 'active', profile: { nick: p.n, description: p.d, tags: p.tags } })
        this.pushMsg(from, { id: localId(), at, from: 'system', kind: 'text', text: tr().sys.mutual })
        if (p.text) this.pushMsg(from, { id: localId(), at, from: 'them', kind: 'text', text: p.text })
        void this.send(from, { t: 'acc' })
        return
      }
      if (conv) return // già in corso o chiusa
      const pending = Object.values(this.state.convs).filter((c) => c.status === 'incoming').length
      if (pending >= MAX_PENDING_REQUESTS) return
      const messages: Msg[] = p.text ? [{ id: localId(), at, from: 'them', kind: 'text', text: p.text }] : []
      this.setConv({
        pubkey: from,
        status: 'incoming',
        profile: { nick: p.n, description: p.d, tags: p.tags },
        messages,
        unread: 1,
        updatedAt: at,
      })
      return
    }

    if (!conv) return

    // Chiamate: solo nelle chat attive. Audio e video poi vanno diretti tra i telefoni.
    if (p.t === 'call' || p.t === 'call-ans' || p.t === 'call-end') {
      if (conv.status !== 'active') return
      // Già in una chiamata di gruppo: occupato.
      if (p.t === 'call' && this.groupCalls.inCall) return void this.send(from, { t: 'call-end', cid: p.cid, reason: 'busy' })
      this.calls.onPayload(from, p)
      return
    }

    switch (p.t) {
      case 'acc':
        if (conv.status !== 'outgoing') return
        this.updateConv(from, { status: 'active' })
        this.pushMsg(from, { id: localId(), at, from: 'system', kind: 'text', text: tr().sys.accepted })
        return
      case 'dec':
        if (conv.status !== 'outgoing') return
        this.updateConv(from, { status: 'declined' })
        this.pushMsg(from, { id: localId(), at, from: 'system', kind: 'text', text: tr().sys.declined })
        return
      case 'bye':
        if (conv.status !== 'active') return
        this.cancelOutbox(from)
        this.calls.endWith(from)
        this.updateConv(from, { status: 'closed' })
        this.pushMsg(from, { id: localId(), at, from: 'system', kind: 'text', text: tr().sys.closedByPeer })
        return
      case 'ack': {
        const o = this.outbox.get(p.mid)
        if (!o || o.pubkey !== from) return
        clearTimeout(o.timer)
        this.outbox.delete(p.mid)
        this.updateMsg(from, p.mid, { delivery: 'delivered' })
        return
      }
      case 'seen':
        this.updateMsg(from, p.mid, { seen: true })
        return
      case 'got': {
        const u = this.uploads.get(p.mid)
        if (u && u.pubkey === from) void this.deleteUpload(p.mid)
        return
      }
    }

    // Contenuti: solo in chat attive. Conferma sempre (anche i doppioni: l'ack precedente può essersi perso).
    if (conv.status !== 'active') return
    void this.send(from, { t: 'ack', mid: p.mid })
    const key = `${from}:${p.mid}`
    if (this.seen.has(key)) return
    this.seen.add(key)

    if (p.t === 'msg') this.pushMsg(from, { id: p.mid, at, from: 'them', kind: 'text', text: p.text })
    if (p.t === 'loc') this.pushMsg(from, { id: p.mid, at, from: 'them', kind: 'loc', lat: p.lat, lon: p.lon, acc: p.acc, exp: p.exp })
    if (p.t === 'img') {
      this.pushMsg(from, {
        id: p.mid, at, from: 'them', kind: 'media', media: 'image', state: 'ready', url: p.data, ...(p.ttl ? { ttl: p.ttl } : {}),
      })
    }
    if (p.t === 'blob') void this.receiveBlob(from, p)
  }

  /** `from`: la conversazione (persona o gruppo). `author`: nei gruppi, chi ha inviato il file. */
  private async receiveBlob(from: string, p: Extract<Payload, { t: 'blob' }>, author?: string) {
    const epoch = this.epoch
    const media = isVideoMime(p.mime) ? 'video' : 'image'
    this.pushMsg(from, {
      id: p.mid, at: Date.now(), from: 'them', kind: 'media', media, state: 'loading', progress: 0, gif: p.mime === GIF_MIME,
      ...(author ? { author } : {}),
      ...(p.ttl ? { ttl: p.ttl } : {}),
    })
    if (!isAllowedBlobUrl(p.url)) {
      this.updateMsg(from, p.mid, { state: 'failed', note: tr().err.linkNotAllowed })
      return
    }
    let last = 0
    try {
      const blob = await downloadDecrypt(p, (f) => {
        if (f - last < 0.05 && f < 1) return
        last = f
        if (epoch === this.epoch) this.updateMsg(from, p.mid, { progress: f })
      })
      if (epoch !== this.epoch) return
      const duration = media === 'video' ? (await probeVideo(blob)).duration : undefined
      this.updateMsg(from, p.mid, { state: 'ready', url: this.trackUrl(blob), progress: 1, duration })
      if (author) void this.send(author, { t: 'g-got', gid: from, mid: p.mid })
      else void this.send(from, { t: 'got', mid: p.mid })
    } catch (e) {
      if (epoch === this.epoch) this.updateMsg(from, p.mid, { state: 'failed', note: (e as Error).message })
    }
  }

  // --- contenuti a tempo ---

  /**
   * Apertura di un contenuto a tempo (una sola volta). Resta visibile per `ttl` secondi,
   * o per tutta la durata del video se più lunga; poi viene distrutto.
   * Non si possono impedire screenshot o registrazioni dello schermo: lo dice anche l'interfaccia.
   */
  openTimed(pubkey: string, mid: string): number | null {
    const m = this.state.convs[pubkey]?.messages.find((x) => x.id === mid)
    if (!m || m.kind !== 'media' || m.from !== 'them' || !m.ttl || m.opened || m.state !== 'ready') return null
    if (m.viewingUntil) return m.viewingUntil
    const ms = Math.max(m.ttl, Math.ceil(m.duration ?? 0)) * 1000
    const until = Date.now() + ms
    this.updateMsg(pubkey, mid, { viewingUntil: until })
    this.viewTimers.set(mid, setTimeout(() => this.expireTimed(pubkey, mid), ms))
    if (!this.state.convs[pubkey]?.group) void this.send(pubkey, { t: 'seen', mid })
    return until
  }

  /** Distrugge un contenuto a tempo: rilascia il file in memoria e ne toglie il riferimento. */
  expireTimed(pubkey: string, mid: string) {
    const m = this.state.convs[pubkey]?.messages.find((x) => x.id === mid)
    if (!m || m.kind !== 'media' || !m.ttl || m.opened) return
    clearTimeout(this.viewTimers.get(mid))
    this.viewTimers.delete(mid)
    if (m.url?.startsWith('blob:')) {
      URL.revokeObjectURL(m.url)
      this.objectUrls = this.objectUrls.filter((u) => u !== m.url)
    }
    this.updateMsg(pubkey, mid, { opened: true, url: undefined, viewingUntil: undefined })
  }

  // --- messaggi privati: invio ---

  /** Cifra (NIP-44), sigilla e incarta (NIP-59) e pubblica sui relay inbox del destinatario. */
  private async send(to: string, p: Payload): Promise<boolean> {
    if (!this.pool || !this.sk) return false
    const pool = this.pool
    const wrap = nip17.wrapEvent(this.sk, { publicKey: to }, encodePayload(p))
    const relays = await this.inboxRelaysFor(to)
    try {
      await Promise.any(pool.publish(relays, wrap))
      return true
    } catch {
      return false
    }
  }

  /** Invio con conferma di ricezione e reinvio automatico. */
  private sendContent(pubkey: string, payload: ContentPayload) {
    const conv = this.state.convs[pubkey]
    if (conv?.group) return this.gSend(conv, payload)
    const o: Outgoing = { pubkey, payload, attempts: 0 }
    this.outbox.set(payload.mid, o)
    void this.attempt(payload.mid)
  }

  private async attempt(mid: string) {
    const o = this.outbox.get(mid)
    if (!o) return
    o.attempts++
    this.updateMsg(o.pubkey, mid, { delivery: 'sending' })
    const ok = await this.send(o.pubkey, o.payload)
    if (this.outbox.get(mid) !== o) return // confermato o annullato nel frattempo
    if (ok) this.updateMsg(o.pubkey, mid, { delivery: 'sent' })
    o.timer = setTimeout(() => {
      if (this.outbox.get(mid) !== o) return
      if (o.attempts < MAX_SEND_ATTEMPTS) void this.attempt(mid)
      else this.updateMsg(o.pubkey, mid, { delivery: 'failed' }) // resta in outbox per "Riprova"
    }, ACK_TIMEOUT_MS)
  }

  retry(pubkey: string, mid: string) {
    const g = this.gOutbox.get(mid)
    if (g && g.gid === pubkey && this.state.convs[pubkey]?.status === 'active') {
      clearTimeout(g.timer)
      g.attempts = 0
      void this.gAttempt(mid)
      return
    }
    const o = this.outbox.get(mid)
    if (!o || o.pubkey !== pubkey || this.state.convs[pubkey]?.status !== 'active') return
    clearTimeout(o.timer)
    o.attempts = 0
    void this.attempt(mid)
  }

  private cancelOutbox(pubkey: string) {
    for (const [mid, o] of this.gOutbox) {
      if (o.gid !== pubkey) continue
      clearTimeout(o.timer)
      this.gOutbox.delete(mid)
    }
    for (const [mid, o] of this.outbox) {
      if (o.pubkey !== pubkey) continue
      clearTimeout(o.timer)
      this.outbox.delete(mid)
      this.updateMsg(pubkey, mid, { delivery: 'failed' })
    }
  }

  // --- foto ---
  private trackUrl(blob: Blob) {
    const u = URL.createObjectURL(blob)
    this.objectUrls.push(u)
    return u
  }

  private deleteUpload(mid: string): Promise<void> {
    const u = this.uploads.get(mid)
    if (!u || !this.sk) return Promise.resolve()
    clearTimeout(u.timer)
    this.uploads.delete(mid)
    return deleteUploaded(u.up, this.sk).catch(() => {})
  }

  private deleteAllUploads(): Promise<void>[] {
    return [...this.uploads.keys()].map((mid) => this.deleteUpload(mid))
  }

  /**
   * Foto o video, normali o a tempo. Cifrati su Blossom; per le foto, se nessun server risponde,
   * versione compressa dentro il messaggio. Lancia un errore se il file non è accettabile.
   */
  async sendMedia(pubkey: string, file: File, ttl?: ViewTimer) {
    if (this.state.convs[pubkey]?.status !== 'active' || !this.sk) return
    const sk = this.sk
    const epoch = this.epoch
    const isVideo = file.type.startsWith('video/')
    const isGif = file.type === 'image/gif'
    const media = isVideo ? 'video' : 'image'
    const prepared = isVideo ? await prepareVideo(file) : isGif ? await prepareGif(file) : await preparePhoto(file)
    if (epoch !== this.epoch) return
    const mid = randomHex(8)
    // Chi invia un contenuto a tempo non lo conserva: niente anteprima dopo l'invio.
    const url = ttl ? undefined : this.trackUrl(prepared)
    this.pushMsg(pubkey, {
      id: mid, at: Date.now(), from: 'me', kind: 'media', media, state: 'loading', url, delivery: 'sending', gif: isGif,
      ...(ttl ? { ttl } : {}),
    })
    const extra = ttl ? { ttl } : {}
    try {
      const up = await uploadEncrypted(prepared, sk)
      if (epoch !== this.epoch) return void deleteUploaded(up, sk).catch(() => {})
      // I file restano sul server al massimo BLOB_DELETE_AFTER_MS anche se nessuno li scarica.
      const conv = this.state.convs[pubkey]
      this.uploads.set(mid, {
        pubkey, up, expiresAt: Date.now() + BLOB_DELETE_AFTER_MS,
        timer: setTimeout(() => void this.deleteUpload(mid), BLOB_DELETE_AFTER_MS),
        ...(conv?.group ? { waiting: new Set(this.otherMembers(conv)) } : {}),
      })
      this.updateMsg(pubkey, mid, { state: 'ready' })
      const { url: link, sha256, size, key, iv, mime } = up
      this.sendContent(pubkey, { t: 'blob', mid, url: link, sha256, size, key, iv, mime, ...extra })
    } catch (e) {
      if (epoch !== this.epoch) return
      if (isVideo) {
        this.updateMsg(pubkey, mid, { state: 'failed', note: tr().err.videoNoServer, delivery: 'failed' })
        console.warn((e as Error).message)
        return
      }
      try {
        const data = await compressPhoto(prepared)
        this.updateMsg(pubkey, mid, { state: 'ready', note: tr().err.photoFallback })
        this.sendContent(pubkey, { t: 'img', mid, data, ...extra })
      } catch (e2) {
        this.updateMsg(pubkey, mid, { state: 'failed', note: (e2 as Error).message, delivery: 'failed' })
      }
    }
  }

  // --- stato conversazioni ---
  private setConv(c: Conv) {
    this.set({ convs: { ...this.state.convs, [c.pubkey]: c } })
  }
  private updateConv(pubkey: string, patch: Partial<Conv>) {
    const c = this.state.convs[pubkey]
    if (c) this.setConv({ ...c, ...patch, updatedAt: Date.now() })
  }
  private pushMsg(pubkey: string, m: Msg) {
    const c = this.state.convs[pubkey]
    if (!c) return
    this.setConv({
      ...c,
      messages: [...c.messages, m],
      unread: m.from === 'them' ? c.unread + 1 : c.unread,
      updatedAt: Date.now(),
    })
  }
  private updateMsg(pubkey: string, id: string, patch: Record<string, unknown>) {
    const c = this.state.convs[pubkey]
    if (!c || !c.messages.some((m) => m.id === id)) return
    const messages = c.messages.map((m) => (m.id === id && m.from !== 'system' ? ({ ...m, ...patch } as Msg) : m))
    this.setConv({ ...c, messages })
  }
  private failNotice(pubkey: string) {
    this.pushMsg(pubkey, { id: localId(), at: Date.now(), from: 'system', kind: 'text', text: tr().sys.sendFailed })
  }

  // --- azioni utente ---
  async requestChat(pubkey: string, text: string) {
    const peer = this.state.peers[pubkey]
    if (!peer || this.state.convs[pubkey]) return
    const at = Date.now()
    const t = text.trim()
    this.setConv({
      pubkey,
      status: 'outgoing',
      profile: { nick: peer.nick, description: peer.description, tags: peer.tags },
      messages: t ? [{ id: localId(), at, from: 'me', kind: 'text', text: t }] : [],
      unread: 0,
      updatedAt: at,
    })
    const ok = await this.send(pubkey, {
      t: 'req',
      n: this.myNick(),
      d: this.state.profile.description,
      tags: this.state.profile.tags,
      text: t,
      ib: this.state.net.inbox.filter((u) => INBOX_POOL.includes(u)),
    })
    if (!ok) this.failNotice(pubkey)
  }

  async accept(pubkey: string) {
    if (this.state.convs[pubkey]?.status !== 'incoming') return
    this.updateConv(pubkey, { status: 'active' })
    this.pushMsg(pubkey, { id: localId(), at: Date.now(), from: 'system', kind: 'text', text: tr().sys.youAccepted })
    if (!(await this.send(pubkey, { t: 'acc' }))) this.failNotice(pubkey)
  }

  async decline(pubkey: string) {
    if (this.state.convs[pubkey]?.status !== 'incoming') return
    const convs = { ...this.state.convs }
    delete convs[pubkey]
    this.set({ convs })
    await this.send(pubkey, { t: 'dec' })
  }

  sendText(pubkey: string, text: string) {
    const t = text.trim()
    if (!t || this.state.convs[pubkey]?.status !== 'active') return
    const mid = randomHex(8)
    this.pushMsg(pubkey, { id: mid, at: Date.now(), from: 'me', kind: 'text', text: t, delivery: 'sending' })
    this.sendContent(pubkey, { t: 'msg', mid, text: t })
  }

  async shareLocation(pubkey: string) {
    if (this.state.convs[pubkey]?.status !== 'active') return
    let fix: Fix
    try {
      fix = await preciseFix()
    } catch (e) {
      this.pushMsg(pubkey, { id: localId(), at: Date.now(), from: 'system', kind: 'text', text: tr().sys.locationUnavailable((e as Error).message) })
      return
    }
    const mid = randomHex(8)
    const exp = Date.now() + LOCATION_SHARE_TTL_MS
    this.pushMsg(pubkey, { id: mid, at: Date.now(), from: 'me', kind: 'loc', lat: fix.lat, lon: fix.lon, acc: fix.acc, exp, delivery: 'sending' })
    this.sendContent(pubkey, { t: 'loc', mid, lat: fix.lat, lon: fix.lon, acc: fix.acc, exp })
  }

  async closeChat(pubkey: string) {
    const c = this.state.convs[pubkey]
    if (!c) return
    if (c.group) return this.leaveGroup(pubkey)
    this.cancelOutbox(pubkey)
    this.calls.endWith(pubkey)
    if (c.status === 'active') void this.send(pubkey, { t: 'bye' })
    const convs = { ...this.state.convs }
    delete convs[pubkey]
    this.set({ convs })
  }

  block(pubkey: string) {
    if (this.state.convs[pubkey]?.group) return
    void this.closeChat(pubkey)
    for (const c of Object.values(this.state.convs)) if (c.group) this.groupCalls.peerGone(c.pubkey, pubkey)
    const peers = { ...this.state.peers }
    delete peers[pubkey]
    this.set({ blocked: [...this.state.blocked, pubkey], peers })
  }

  markRead(pubkey: string) {
    const c = this.state.convs[pubkey]
    if (c && c.unread) this.setConv({ ...c, unread: 0 })
  }
  // ---------- Gruppi ----------
  //
  // Nessun server di gruppo e nessuna chiave condivisa: ogni messaggio è una normale busta NIP-17
  // per ciascun membro. Chi riceve verifica che il mittente sia nell'elenco dei membri.

  /** Io come membro di un gruppo: nickname e relay su cui ricevo. */
  private meAsMember(): GroupMember {
    return { pk: this.pk ?? '', n: this.myNick(), ib: this.state.net.inbox.filter((u) => INBOX_POOL.includes(u)) }
  }

  /** Gli altri membri (esclusi quelli bloccati). */
  private otherMembers(c: Conv): string[] {
    return (c.group?.members ?? []).map((m) => m.pk).filter((pk) => pk !== this.pk && !this.state.blocked.includes(pk))
  }

  /** Invia a tutti gli altri membri (o a `to`). */
  private toMembers(c: Conv, p: Payload, to = this.otherMembers(c)): Promise<boolean>[] {
    return to.map((pk) => this.send(pk, p))
  }

  private setGroup(gid: string, patch: Partial<GroupInfo>) {
    const c = this.state.convs[gid]
    if (c?.group) this.setConv({ ...c, group: { ...c.group, ...patch }, updatedAt: Date.now() })
  }

  private sys(key: string, text: string) {
    this.pushMsg(key, { id: localId(), at: Date.now(), from: 'system', kind: 'text', text })
  }

  /** L'admin invia a tutti (compresi `extra`, es. chi è appena stato rimosso) l'elenco aggiornato. */
  private publishMembers(gid: string, extra: string[] = []) {
    const c = this.state.convs[gid]
    if (!c?.group || c.group.admin !== this.pk) return
    const { v, admin, members } = c.group
    const p: Payload = { t: 'g-mem', gid, name: c.profile.nick, v, admin, members }
    this.toMembers(c, p, uniq([...this.otherMembers(c), ...extra]))
  }

  /** Persone che posso invitare: chi è in zona e chi è in una chat privata attiva. */
  groupCandidates(gid?: string): GroupMember[] {
    const g = gid ? this.state.convs[gid]?.group : undefined
    const taken = new Set([...(g?.members ?? []), ...(g?.invited ?? [])].map((m) => m.pk))
    const out = new Map<string, GroupMember>()
    for (const c of Object.values(this.state.convs)) {
      if (!c.group && c.status === 'active') out.set(c.pubkey, { pk: c.pubkey, n: c.profile.nick, ib: this.declaredInbox.get(c.pubkey) ?? [] })
    }
    for (const p of Object.values(this.state.peers)) {
      if (!out.has(p.pubkey)) out.set(p.pubkey, { pk: p.pubkey, n: p.nick, ib: p.inbox })
    }
    return [...out.values()].filter((m) => !taken.has(m.pk) && !this.state.blocked.includes(m.pk))
  }

  /** Crea un gruppo e invita le persone scelte. Ritorna l'id del gruppo. */
  createGroup(name: string, invitees: string[], text = ''): string | null {
    const n = cleanGroupName(name)
    if (!n || !this.pk) return null
    const gid = randomHex(32)
    this.setConv({
      pubkey: gid,
      status: 'active',
      profile: { nick: n, description: '', tags: [] },
      group: { admin: this.pk, v: 1, members: [this.meAsMember()], invited: [] },
      messages: [{ id: localId(), at: Date.now(), from: 'system', kind: 'text', text: tr().groups.created }],
      unread: 0,
      updatedAt: Date.now(),
    })
    for (const pk of invitees.slice(0, MAX_GROUP_MEMBERS - 1)) void this.inviteToGroup(gid, pk, text)
    return gid
  }

  /** Invita una persona (solo l'admin). L'invito mostra chi c'è già nel gruppo. */
  async inviteToGroup(gid: string, pk: string, text = '') {
    const c = this.state.convs[gid]
    const g = c?.group
    if (!c || !g || c.status !== 'active' || g.admin !== this.pk) return
    if (g.members.length + g.invited.length >= MAX_GROUP_MEMBERS) return
    const who = this.groupCandidates(gid).find((m) => m.pk === pk)
    if (!who) return
    this.noteInbox(pk, who.ib)
    this.setGroup(gid, { invited: [...g.invited, who] })
    this.sys(gid, tr().groups.invited(who.n))
    const ok = await this.send(pk, {
      t: 'g-inv', gid, name: c.profile.nick, v: g.v, admin: g.admin, members: g.members, text: text.trim(),
    })
    if (!ok) this.failNotice(gid)
  }

  /** Accetto un invito: lo dico all'admin, che aggiorna l'elenco per tutti. */
  async acceptGroup(gid: string) {
    const c = this.state.convs[gid]
    if (!c?.group || c.status !== 'incoming' || !this.pk) return
    const me = this.meAsMember()
    this.updateConv(gid, { status: 'active', group: { ...c.group, members: [...c.group.members, me] } })
    this.sys(gid, tr().groups.youJoined)
    if (!(await this.send(c.group.admin, { t: 'g-join', gid, n: me.n, ib: me.ib }))) this.failNotice(gid)
  }

  async declineGroup(gid: string) {
    const c = this.state.convs[gid]
    if (!c?.group || c.status !== 'incoming') return
    const convs = { ...this.state.convs }
    delete convs[gid]
    this.set({ convs })
    await this.send(c.group.admin, { t: 'g-dec', gid })
  }

  /** Esco dal gruppo: lo dico a tutti e lo tolgo dalla lista. */
  leaveGroup(gid: string) {
    const c = this.state.convs[gid]
    if (!c?.group) return
    this.cancelOutbox(gid)
    this.groupCalls.endGroup(gid)
    if (c.status === 'active') this.toMembers(c, { t: 'g-leave', gid })
    if (c.status === 'incoming') void this.send(c.group.admin, { t: 'g-dec', gid })
    const convs = { ...this.state.convs }
    delete convs[gid]
    this.set({ convs })
  }

  /** L'admin toglie un membro (o ritira un invito). */
  removeFromGroup(gid: string, pk: string) {
    const c = this.state.convs[gid]
    const g = c?.group
    if (!c || !g || g.admin !== this.pk || pk === this.pk) return
    const m = g.members.find((x) => x.pk === pk) ?? g.invited.find((x) => x.pk === pk)
    if (!m) return
    this.setGroup(gid, {
      members: g.members.filter((x) => x.pk !== pk),
      invited: g.invited.filter((x) => x.pk !== pk),
      v: g.v + 1,
    })
    this.dropPending(gid, pk)
    this.sys(gid, tr().groups.removed(m.n))
    this.publishMembers(gid, [pk])
  }

  /** Un membro uscito non deve più confermare né scaricare nulla. */
  private dropPending(gid: string, pk: string) {
    this.groupCalls.peerGone(gid, pk)
    for (const [mid, o] of this.gOutbox) if (o.gid === gid && o.pending.delete(pk)) this.gSettle(mid)
    for (const [mid, u] of this.uploads) if (u.pubkey === gid && u.waiting?.delete(pk) && !u.waiting.size) void this.deleteUpload(mid)
  }

  /** Invio a tutti i membri con conferma di ricezione da ciascuno e reinvio a chi manca. */
  private gSend(c: Conv, payload: ContentPayload) {
    const pending = new Set(this.otherMembers(c))
    this.gOutbox.set(payload.mid, { gid: c.pubkey, payload, pending, acked: 0, attempts: 0 })
    if (!pending.size) {
      // Da soli nel gruppo: niente da consegnare.
      this.gOutbox.delete(payload.mid)
      this.updateMsg(c.pubkey, payload.mid, { delivery: 'sent' })
      return
    }
    void this.gAttempt(payload.mid)
  }

  private async gAttempt(mid: string) {
    const o = this.gOutbox.get(mid)
    const c = o && this.state.convs[o.gid]
    if (!o || !c) return
    o.attempts++
    if (!o.acked) this.updateMsg(o.gid, mid, { delivery: 'sending' })
    const results = await Promise.all(this.toMembers(c, { t: 'g-c', gid: o.gid, c: o.payload }, [...o.pending]))
    if (this.gOutbox.get(mid) !== o) return
    if (results.some(Boolean) && !o.acked) this.updateMsg(o.gid, mid, { delivery: 'sent' })
    o.timer = setTimeout(() => {
      if (this.gOutbox.get(mid) !== o) return
      if (o.attempts < MAX_SEND_ATTEMPTS) void this.gAttempt(mid)
      else if (!o.acked) this.updateMsg(o.gid, mid, { delivery: 'failed' }) // resta in coda per "Riprova"
      else this.gOutbox.delete(mid) // arrivato ad almeno una persona: chi manca lo perde
    }, ACK_TIMEOUT_MS)
  }

  /** Consegnato a tutti → doppia spunta. */
  private gSettle(mid: string) {
    const o = this.gOutbox.get(mid)
    if (!o || o.pending.size) return
    clearTimeout(o.timer)
    this.gOutbox.delete(mid)
    this.updateMsg(o.gid, mid, { delivery: 'delivered' })
  }

  private onGroupPayload(from: string, p: GroupPayload) {
    const c = this.state.convs[p.gid]
    const g = c?.group
    if (c && !g) return // id già usato da una chat privata: ignorato
    const T = tr().groups
    const isMember = !!g?.members.some((m) => m.pk === from)
    const nickOf = (pk: string) => g?.members.find((m) => m.pk === pk)?.n ?? g?.invited.find((m) => m.pk === pk)?.n ?? '—'

    switch (p.t) {
      case 'g-inv': {
        if (from !== p.admin || p.members.some((m) => m.pk === this.pk)) return
        if (c && c.status !== 'closed') return // già invitato o già dentro (dopo un'uscita forzata si può rientrare)
        const pending = Object.values(this.state.convs).filter((x) => x.status === 'incoming').length
        if (pending >= MAX_PENDING_REQUESTS) return
        p.members.forEach((m) => this.noteInbox(m.pk, m.ib))
        const at = Date.now()
        this.setConv({
          pubkey: p.gid,
          status: 'incoming',
          profile: { nick: p.name, description: '', tags: [] },
          group: { admin: p.admin, v: p.v, members: p.members, invited: [], invitedBy: from },
          messages: p.text ? [{ id: localId(), at, from: 'them', author: from, kind: 'text', text: p.text }] : [],
          unread: 1,
          updatedAt: at,
        })
        return
      }
      case 'g-join': {
        if (!g || c.status !== 'active' || g.admin !== this.pk) return
        if (g.members.some((m) => m.pk === from)) return void this.publishMembers(p.gid) // conferma persa: si rimanda
        if (!g.invited.some((m) => m.pk === from) || g.members.length >= MAX_GROUP_MEMBERS) return
        this.noteInbox(from, p.ib)
        this.setGroup(p.gid, {
          members: [...g.members, { pk: from, n: p.n, ib: p.ib }],
          invited: g.invited.filter((m) => m.pk !== from),
          v: g.v + 1,
        })
        this.sys(p.gid, T.joined(p.n))
        this.publishMembers(p.gid)
        return
      }
      case 'g-dec': {
        if (!g || g.admin !== this.pk || !g.invited.some((m) => m.pk === from)) return
        this.setGroup(p.gid, { invited: g.invited.filter((m) => m.pk !== from) })
        this.sys(p.gid, T.declined(nickOf(from)))
        return
      }
      case 'g-mem': {
        if (!g || c.status === 'closed') return
        // Vale solo l'admin attuale, o chi gli succede se l'admin è uscito.
        // (anche se il suo "esco" non mi è ancora arrivato: il nuovo elenco non lo contiene più).
        const successor = g.members.find((m) => m.pk !== g.admin)?.pk
        const okSender = from === g.admin || (from === successor && !p.members.some((m) => m.pk === g.admin))
        if (!okSender || p.admin !== from || p.v <= g.v) return
        p.members.forEach((m) => this.noteInbox(m.pk, m.ib))
        const inside = p.members.some((m) => m.pk === this.pk)
        if (!inside && c.status === 'active') {
          this.cancelOutbox(p.gid)
          this.groupCalls.endGroup(p.gid)
          this.updateConv(p.gid, { status: 'closed', group: { ...g, v: p.v, members: p.members, admin: p.admin } })
          this.sys(p.gid, T.youWereRemoved)
          return
        }
        if (c.status === 'active') {
          const before = new Set(g.members.map((m) => m.pk))
          const after = new Set(p.members.map((m) => m.pk))
          for (const m of p.members) if (!before.has(m.pk) && m.pk !== this.pk) this.sys(p.gid, T.joined(m.n))
          for (const m of g.members) if (!after.has(m.pk) && m.pk !== this.pk) {
            this.sys(p.gid, T.gone(m.n))
            this.dropPending(p.gid, m.pk)
          }
          if (p.admin !== g.admin && p.admin !== this.pk) this.sys(p.gid, T.newAdmin(p.members.find((m) => m.pk === p.admin)?.n ?? '—'))
        }
        this.updateConv(p.gid, { profile: { ...c.profile, nick: p.name }, group: { ...g, v: p.v, admin: p.admin, members: p.members } })
        return
      }
      case 'g-leave': {
        if (!g || !isMember || from === this.pk) return
        const members = g.members.filter((m) => m.pk !== from)
        this.dropPending(p.gid, from)
        if (c.status === 'active') this.sys(p.gid, T.left(nickOf(from)))
        let admin = g.admin
        let v = g.v
        if (from === g.admin) {
          // Successione: il primo membro rimasto, nell'ordine di ingresso. Tutti calcolano lo stesso.
          admin = members[0]?.pk ?? ''
          if (admin === this.pk) {
            v += 1
            this.sys(p.gid, T.youAreAdmin)
          } else if (admin && c.status === 'active') this.sys(p.gid, T.newAdmin(members[0].n))
        } else if (g.admin === this.pk) v += 1
        this.updateConv(p.gid, { group: { ...g, members, admin, v } })
        if (admin === this.pk) this.publishMembers(p.gid)
        if (c.status === 'incoming' && !members.length) {
          const convs = { ...this.state.convs }
          delete convs[p.gid]
          this.set({ convs })
        }
        return
      }
      case 'gc-in':
      case 'gc-out':
      case 'gc-offer':
      case 'gc-ans':
        if (!g || c.status !== 'active' || !isMember || from === this.pk) return
        this.groupCalls.onPayload(p.gid, from, p)
        return
      case 'g-c': {
        if (!g || c.status !== 'active' || !isMember || from === this.pk) return
        void this.send(from, { t: 'g-ack', gid: p.gid, mid: p.c.mid })
        const key = `${p.gid}:${from}:${p.c.mid}`
        if (this.seen.has(key)) return
        this.seen.add(key)
        const at = Date.now()
        const x = p.c
        const base = { id: x.mid, at, from: 'them' as const, author: from }
        if (x.t === 'msg') this.pushMsg(p.gid, { ...base, kind: 'text', text: x.text })
        if (x.t === 'loc') this.pushMsg(p.gid, { ...base, kind: 'loc', lat: x.lat, lon: x.lon, acc: x.acc, exp: x.exp })
        if (x.t === 'img') this.pushMsg(p.gid, { ...base, kind: 'media', media: 'image', state: 'ready', url: x.data, ...(x.ttl ? { ttl: x.ttl } : {}) })
        if (x.t === 'blob') void this.receiveBlob(p.gid, x, from)
        return
      }
      case 'g-ack': {
        const o = this.gOutbox.get(p.mid)
        if (!o || o.gid !== p.gid || !o.pending.delete(from)) return
        o.acked++
        if (o.acked === 1) this.updateMsg(o.gid, p.mid, { delivery: 'sent' })
        this.gSettle(p.mid)
        return
      }
      case 'g-got': {
        const u = this.uploads.get(p.mid)
        if (!u || u.pubkey !== p.gid || !u.waiting?.delete(from)) return
        if (!u.waiting.size) void this.deleteUpload(p.mid)
        return
      }
    }
  }
}

export const session = new Session()

// Solo in sviluppo: accesso dalla console per i test manuali.
if (import.meta.env.DEV) (window as unknown as { duepassiqui: Session }).duepassiqui = session
