import { SimplePool } from 'nostr-tools/pool'
import { finalizeEvent, generateSecretKey, getPublicKey, type NostrEvent } from 'nostr-tools/pure'
import { getPow } from 'nostr-tools/nip13'
import { mine, mineNow } from './pow'
import * as nip17 from 'nostr-tools/nip17'
import {
  ACK_TIMEOUT_MS,
  APP_TAG,
  BLOB_DELETE_AFTER_MS,
  INBOX_POOL,
  KIND_PRESENCE,
  KIND_BIZ,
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
  KIND_REPORT,
  REPORT_POW,
  REPORT_TTL_S,
  REPORT_THRESHOLD,
  TYPING_SEND_EVERY_MS,
  TYPING_SHOW_MS,
  MAX_AUDIO_BYTES,
  KIND_ZONE,
  GEOHASH_PRECISION,
  ZONE_POW,
  MAX_POST,
  POST_EVERY_MS,
  OPEN_GROUP_TTL_S,
  OPEN_GROUP_REFRESH_MS,
  NEAR_TTL_MS,
  NEAR_SEND_MS,
} from './config'
import { contactSeen, getContact, isContact, markContactSeen, setContact } from './contacts'
import { subscribeVault, vaultKemSeed, vaultKey, vaultPub } from './vault'
import { b64 as pqB64, forgetPq, isB64Len, KEM_CT_BYTES, KEM_PK_BYTES, kemFor, open as pqOpen, seal as pqSeal } from './pq'
import { Transfers, canReceiveFolder, type FileEnd } from './transfer'
import { KIND_EPHEMERAL_WRAP, ephemeralWrap, unwrapAny } from './ephemeral'
import { HEARTBEAT_MS, showOnline, subscribeShowOnline } from './online'
import { deleteUploaded, downloadDecrypt, isAllowedBlobUrl, uploadEncrypted, type BlobRef, type Uploaded } from './blossom'
import { areaOf, cellDistanceKm, cellOf, preciseFix, watchFix, type Fix } from './geo'
import { compressPhoto, prepareGif, preparePhoto } from './image'
import { prepareVideo, probeVideo } from './video'
import {
  cleanGroupName,
  cleanInbox,
  cleanNick,
  cleanProfile,
  decodePayload,
  encodePayload,
  leaveContent,
  parsePresence,
  presenceContent,
  isRadius,
  isValidNick,
  isVideoMime,
  isAudioMime,
  GIF_MIME,
  PDF_MIME,
  isAvKind,
  IMAGE_MIME,
  maxBytesFor,
  cleanPlace,
  MAX_VOICE_S,
  REACTIONS,
  EDIT_WINDOW_MS,
  isDisappear,
  MAX_QUOTE,
  type Reply,
  type Availability,
  type AvailabilityKind,
  type ContentPayload,
  type Reaction,
  type GroupMember,
  type LightMode,
  type GroupPayload,
  type Radius,
  type ViewTimer,
  type Payload,
  type Presence,
  type Profile,
} from './protocol'
import { probeRelays, rankRelays } from './relays'
import { fastReconnect, healRelays } from './relayHealth'
import { Calls } from './calls'
import { GroupCalls } from './groupCalls'
import { SilentDisco } from './disco'
import { lightwave } from './lightwave'
import { addStar } from './stars'
import { clearSession, fromHex, loadSession, saveSession, savedChatCount, selectStore } from './store'
import { cachedHealth, forgetLastCell, lastCell, saveHealth, saveLastCell } from './warm'
import { tr } from '../i18n'
import { bizContent, bizLeaveContent, bizLinkHash, bizTags, parseBiz, parseBizLink, type Biz, type BizKind, type Catalog } from './biz'
import { saveShopKey, saveShopTicket, setShopOpen, shopConfig, shopKey, shopMissing, shopTicket } from './shop'
import { setFollow } from './follow'
import { blockedForever, longIdentity, longKey, rememberBlock, rememberMet, saveTicket, trust } from './identity'
import { mineTicket, validTicket } from './ticket'
import { acceptOffer, finishOffer, makeOffer, open as openSealed, seal, wipe, type Keys, type Offer, type OfferPriv, type Sealed } from './secret'
import { hasAccepted } from './terms'
import { loadFound, openSpot, placeTag, roomCell, saveFound, sealSpot, spotCell, spotCellsAround, spotTag, timeOpen, timeSeal, type FoundSpot } from './spots'
import { beaconSeed } from './beacon'
import { ROULETTE_CHAT_MS, ROULETTE_DECIDE_MS, ROULETTE_SEEK_MS, roulettePartner, rouletteSlot } from './roulette'
import { HOME_FIX_MS, HOME_STILL_MS, HOME_ASK_MS, HOME_SIGNAL_ALARM_MS } from './config'
import { KIND_ROOM, ROOM_POW, ROOM_TTL_S, ROOM_EVERY_MS, MAX_ROOM_MSG, MAX_TRIP_DAYS, TRIP_AHEAD_DAYS, TRIP_SEE_KM, CAPSULE_MAX_DAYS } from './config'
import ngeohash from 'ngeohash'
import { cityById } from './places'
import { KIND_SPOT, MAX_SPOT, SPOT_EVERY_MS, SPOT_MAX_DAYS, SPOT_POW, MAX_EVENT_MEMBERS, MAX_PLANS_PER_DAY, PLAN_AHEAD_MS, PLAN_LASTS_MS } from './config'
import { bytesToHex } from '@noble/hashes/utils.js'
import { KIND_VOUCH, REP_CACHE_MS, TICKET_REQUIRED_FROM, VOUCH_NS, VOUCH_POW } from './config'
import { BIZ_POW, MAX_MESSAGE } from './config'

/**
 * Gestore di eventi dai relay protetto: un evento malformato o un errore nel gestirlo (anche
 * asincrono) si scarta senza interrompere la sottoscrizione né gli altri eventi.
 */
function safeEv(what: string, fn: (ev: NostrEvent) => unknown) {
  const report = (e: unknown) => console.warn(`[DuePassiQui] evento ${what} scartato`, e)
  return (ev: NostrEvent) => {
    try {
      const r = fn(ev)
      if (r instanceof Promise) r.catch(report)
    } catch (e) {
      report(e)
    }
  }
}

// ---------- Stato ----------

export type Delivery = 'sending' | 'sent' | 'delivered' | 'failed'
type From = 'me' | 'them'
/**
 * author: chi ha scritto (solo nei gruppi). reactions: chiave di chi reagisce → emoji (una a testa;
 * la mia è sotto la mia chiave).
 */
type Base = { id: string; at: number; author?: string; reactions?: Record<string, string>; xp?: number /* scade a questo istante (messaggi a tempo) */ }

export type Msg =
  | (Base & { from: From; kind: 'text'; text: string; delivery?: Delivery; qr?: string[]; reply?: Reply; edited?: boolean }) // qr: risposte rapide di un'attività
  | (Base & { from: From; kind: 'menu'; cat: Catalog; delivery?: Delivery }) // listino di un'attività
  | (Base & { from: From; kind: 'loc'; lat: number; lon: number; acc: number; exp: number; delivery?: Delivery })
  | (Base & {
      from: From
      kind: 'media'
      media: 'image' | 'video' | 'audio' | 'pdf' // pdf: documento di un'attività (menu, listino)
      name?: string // pdf: nome del file
      size?: number // pdf: dimensione (byte)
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
  | (Base & {
      from: From
      kind: 'meet' // "Ci vediamo qui": proposta d'incontro
      place: string
      meetAt: number // ora dell'incontro (ms)
      lat?: number
      lon?: number
      answers: Record<string, boolean> // chiave → accetta / non può
      delivery?: Delivery
    })
  // File o cartella diretti tra i dispositivi (transfer.ts): id = id del trasferimento. end: come è finito.
  | (Base & { from: From; kind: 'file'; name: string; size: number; mime: string; count?: number; end?: FileEnd; delivery?: Delivery })
  | (Base & { from: 'system'; kind: 'text'; text: string })

export type ConvStatus = 'outgoing' | 'incoming' | 'active' | 'declined' | 'closed'

/**
 * Gruppo: l'elenco dei membri (me compreso), nell'ordine di ingresso. `admin` lo aggiorna e lo
 * invia a tutti con una versione crescente `v`. `invited`: inviti in attesa (solo per l'admin).
 */
export type GroupInfo = {
  /** Gruppo aperto a chi è in zona: si entra senza invito finché c'è posto. */
  open?: boolean
  /** Evento con QR: fine prevista (ms). Fino a MAX_EVENT_MEMBERS persone, chiamate solo fino a 8. */
  event?: number
  admin: string
  v: number
  members: GroupMember[]
  invited: GroupMember[]
  invitedBy?: string
}

export type Conv = {
  /** Chiave della conversazione: la chiave dell'altra persona, o l'id del gruppo. */
  pubkey: string
  /** Verifica di persona riuscita (codice a 4 cifre letto sull'altro telefono). */
  verified?: boolean
  /**
   * Appuntamento sicuro. role 'me': questa è la chat con il mio contatto fidato, che mi guarda le
   * spalle. role 'guard': sono io il contatto fidato di questa persona.
   */
  safe?: SafeDate
  /** Chat nata dalla roulette: dura fino a `until`, poi resta solo se entrambi scelgono di continuare. */
  roulette?: { until: number; mine?: boolean; theirs?: boolean }
  group?: GroupInfo
  /** Messaggi a tempo: durata in secondi per i nuovi messaggi (assente = spenti). */
  dis?: number
  /**
   * Chat segreta (secret.ts) con `peer`: conversazione a parte, solo in memoria. `mine`: l'ho
   * proposta io. `code`: codice di sicurezza da confrontare sui due telefoni.
   */
  secret?: { peer: string; mine: boolean; code?: string }
  /** Chat con un'attività (bot dell'SDK): niente chiamate, verifica, posizione in tempo reale… */
  biz?: { kind: BizKind; address?: string; hours?: string }
  /** Chat con un contatto salvato: viaggia tra le chiavi profilo (vault.ts), anche da lontano. */
  contact?: true
  /** L'altra persona mi ha lasciato il suo biglietto (chiave profilo e nome). */
  card?: { pk: string; n: string; k?: string }
  /** Chiave ML-KEM dell'altra persona (base64): i messaggi hanno anche lo strato post-quantistico. */
  kem?: string
  /** Le ho lasciato il mio biglietto. */
  cardSent?: boolean
  /** Cosa sa fare il dispositivo dell'altra persona (dir: ricevere cartelle intere). */
  caps?: { dir: boolean }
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
  /** Tipo di errore, quando l'interfaccia offre un rimedio (es. "Usa qui"). */
  errorKind?: 'otherTab' | 'movedTab' | null
  profile: Profile
  extraRelays: string[]
  net: Net
  cell: string | null
  peers: Record<string, Presence>
  /** Attività in zona (bar, negozi, servizi) gestite da un bot. */
  biz: Record<string, Biz>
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
  /** "Disponibile per": annunciato con la presenza finché non scade. */
  available: Availability | null
  /** Chi sta scrivendo: conversazione → chiave → fino a quando (ms). Non salvato. */
  typing: Record<string, Record<string, number>>
  /** Ultimo segnale di vita di chi ho in chat (ms); 0 = è appena uscito (app in background o chiusa). */
  online: Record<string, number>
  /** Segnalazioni in zona: chiave segnalata → numero di persone diverse che l'hanno segnalata. */
  reports: Record<string, number>
  /** Chiavi che ho segnalato io (per non farlo due volte). */
  reported: string[]
  /** Avvicinamento in tempo reale, per chat (non salvato). */
  approach: Record<string, Approach>
  /** Bacheca di zona: messaggi pubblici entro la distanza reciproca, dal più recente. */
  board: BoardPost[]
  /** Gruppi aperti annunciati in zona. */
  zoneGroups: Record<string, ZoneGroup>
  /** Attestati di incontro letti dai relay: chiave → reputazione (non salvato). */
  reputation: Record<string, Reputation>
  /** Tracce lette qui (entro ~100 m), dalla più recente. */
  spots: Spot[]
  /** Tracce trovate e conservate su questo dispositivo. */
  found: FoundSpot[]
  /** Posizione abbastanza precisa per le tracce (accuratezza in metri, null = sconosciuta). */
  spotAcc: number | null
  /** "Sorprendimi" attivo fino a questo istante (ms), oppure null. */
  roulette: { until: number } | null
  /** Faro acceso dall'altra persona: chiave → fino a quando (ms). */
  beacons: Record<string, number>
  /** Appuntamento sicuro con un contatto senza app (via link). */
  safeLink: { gpk: string; url: string; safe: SafeDate } | null
  /** "Ci sarò" annunciati in zona. */
  plans: Plan[]
  /** Modalità viaggio: chi arriva nella mia città (e i miei viaggi). */
  trips: Trip[]
  /** Stanza del posto: messaggi di chi è qui intorno (~200 m), dal più vecchio. */
  room: RoomMsg[]
  /** Chat da aprire dopo un invito o un evento via link. */
  openRequest: string | null
  /**
   * `shop`: questo dispositivo fa da attività (modalità attività, vedi shop.ts): si annuncia come
   * attività, accetta da solo i clienti e li saluta. Mai insieme all'identità personale.
   */
  mode: 'person' | 'shop'
  /** Modalità attività: biglietto d'ingresso pronto (senza, l'annuncio non viene accettato). */
  shopReady: boolean
}

export type Plan = { id: string; pubkey: string; nick: string; k: AvailabilityKind; at: number; place: string; exp: number; ib: string[] }

export type SafeFix = { lat: number; lon: number; acc: number; at: number }
export type SafeDate = {
  role: 'me' | 'guard'
  until: number
  withNick: string
  startedAt: number
  status: 'active' | 'ok' | 'late' | 'sos'
  last?: SafeFix
  /** Promemoria "tutto bene?" già mostrato (solo per role 'me'). */
  reminded?: boolean
  /** Rientro sicuro (invece di un appuntamento): posizione ogni 30 s, arrivo e soste controllati. */
  mode?: 'home'
  /** Rientro, mio: dove arrivo (resta sul dispositivo, non viene mai inviato). */
  dest?: { lat: number; lon: number }
  /** Rientro, mio: ultimo spostamento vero (per accorgersi di una sosta lunga). */
  moved?: { lat: number; lon: number; at: number }
  /** Rientro, mio: da quando chiedo "Tutto ok?" dopo una sosta (senza risposta → aiuto). */
  asked?: number
  /** Rientro, mio: in caso di aiuto avviso anche chi ho conosciuto di persona ed è vicino. */
  helpers?: boolean
  /** Contatto: perché è scattato l'avviso (orario passato o nessun segnale). */
  why?: 'time' | 'signal'
  /** Contatto: avviso di una persona conosciuta di persona che chiede aiuto qui vicino. */
  nearbyHelp?: boolean
}

/** Titolo dell'allarme per il contatto (appuntamento, rientro, aiuto qui vicino). */
export function safeAlarmTitle(nick: string, s: SafeDate): string {
  const T = tr()
  if (s.status === 'sos') return T.safe.alertSos(nick)
  if (s.mode === 'home') return s.why === 'signal' ? T.home.alertSignal(nick) : T.home.alertLate(nick)
  return T.safe.alertLate(nick)
}

export { HOME_ASK_MS, HOME_QUIET_MS } from './config'

export type Spot = {
  id: string; pubkey: string; nick: string; text: string; at: number; exp: number
  /** Immagine allegata: in caricamento, pronta (object URL) o non disponibile. */
  img?: { state: 'loading' | 'ready' | 'failed'; url?: string; gif?: boolean }
  /** Capsula del tempo: si apre all'istante `at` (ms); `tl` è il contenuto cifrato a tempo. */
  capsule?: { at: number; tl: string; open: boolean }
}

export type Trip = { id: string; pubkey: string; nick: string; desc: string; tags: string[]; city: string; from: number; to: number; ib: string[] }
export type RoomMsg = { id: string; pubkey: string; nick: string; text: string; at: number; ib: string[] }

/** count: persone diverse che attestano di averla incontrata; known: quante di queste ho incontrato anch'io. */
export type Reputation = { count: number; known: number; at: number }

export type BoardPost = { id: string; pubkey: string; nick: string; text: string; at: number; exp: number }
export type ZoneGroup = { id: string; gid: string; name: string; admin: string; count: number; at: number; exp: number; inbox: string[] }

/**
 * Avvicinamento: entrambi accettano, poi ognuno manda la propria posizione ogni ~10 s per 15 min.
 * L'interfaccia mostra solo la distanza arrotondata e se ci si avvicina, mai coordinate o mappa.
 */
export type Approach = {
  phase: 'asking' | 'incoming' | 'active'
  exp: number
  dist?: number // metri
  acc?: number // incertezza combinata (m)
  trend?: 'closer' | 'further' | null
  updatedAt?: number
}

const EMPTY_NET: Net = { checked: 0, healthy: 0, presence: [], listen: [], inbox: [] }
const PREFS_KEY = 'duepassiqui.prefs'

type Prefs = { profile: Profile; extraRelays: string[]; remember: boolean; radius: Radius; available?: Availability | null }

const AV_KINDS: readonly string[] = ['coffee', 'drink', 'food', 'walk', 'sport', 'chat']
const loadAv = (x: unknown): Availability | null => {
  const a = x as { k?: unknown; until?: unknown } | null
  return a && typeof a.k === 'string' && AV_KINDS.includes(a.k) && typeof a.until === 'number' && a.until > Date.now()
    ? { k: a.k as AvailabilityKind, until: a.until }
    : null
}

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
        available: loadAv(p.available),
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
/**
 * Una sola scheda attiva per volta (Web Locks). Con `steal` la prendo io e l'altra scheda viene
 * avvisata con `onLost` (si disattiva e lo dice).
 */
function acquireTabLock(steal: boolean, onLost: () => void): Promise<(() => void) | null> {
  if (!('locks' in navigator)) return Promise.resolve(() => {})
  return new Promise((resolve) => {
    let held = false
    navigator.locks
      .request('duepassiqui-active', steal ? { steal: true } : { ifAvailable: true }, (lock) => {
        if (!lock) return resolve(null)
        held = true
        return new Promise<void>((release) => resolve(() => release()))
      })
      .catch(() => {
        // Lock preso da un'altra scheda con "Usa qui".
        if (held) onLost()
        else resolve(() => {})
      })
  })
}

/** 5 caratteri casuali, senza quelli che si confondono (0/o, 1/l/i). */
const SUFFIX_CHARS = 'abcdefghjkmnpqrstuvwxyz23456789'
const randomSuffix = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(5)), (b) => SUFFIX_CHARS[b % SUFFIX_CHARS.length]).join('')

const randomHex = (bytes: number) =>
  Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (b) => b.toString(16).padStart(2, '0')).join('')

let msgCounter = 0
export type ReportReason = 'spam' | 'harass' | 'fake' | 'other'

/** Distanza in metri tra due punti (haversine). */
function distanceM(a: { lat: number; lon: number }, b: { lat: number; lon: number }) {
  const R = 6_371_000
  const toRad = (d: number) => (d * Math.PI) / 180
  const dLat = toRad(b.lat - a.lat)
  const dLon = toRad(b.lon - a.lon)
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLon / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(h))
}

const meetFields = (p: { place: string; at: number; lat?: number; lon?: number }) => ({
  kind: 'meet' as const,
  place: p.place,
  meetAt: p.at,
  ...(p.lat !== undefined && p.lon !== undefined ? { lat: p.lat, lon: p.lon } : {}),
  answers: {} as Record<string, boolean>,
})

const localId = () => `l${Date.now()}-${msgCounter++}`

type SecretPayload = Extract<Payload, { t: 'sx' | 'sx-req' | 'sx-acc' | 'sx-end' }>
type SecretSession = {
  sid: string
  peer: string
  mine: boolean
  offer?: Offer
  priv?: OfferPriv
  keys?: Keys
  /** Messaggi arrivati prima della risposta alla proposta. */
  early: Sealed[]
  queue: Promise<unknown>
}
/** Cosa può passare in una chat segreta: messaggi, foto, video, vocali, posizione, reazioni, conferme. */
const SECRET_INNER = new Set<Payload['t']>(['msg', 'loc', 'img', 'blob', 'rx', 'dis', 'del', 'edit', 'typ', 'ack', 'got', 'seen'])
const uniq = (xs: string[]) => [...new Set(xs)]
const strList = (x: unknown) => (Array.isArray(x) ? x.filter((v): v is string => typeof v === 'string') : [])
/** Buste NIP-17 aperte al secondo, al massimo (vedi onWrap). */
const WRAP_BUDGET = 40
const WRAP_QUEUE_MAX = 2_000
const isGroupPayload = (p: Payload): p is GroupPayload => p.t.startsWith('g-') || p.t.startsWith('gc-') || p.t.startsWith('gd-')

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
/** Cosa accetta un'attività dai clienti. */
const SHOP_PAYLOADS = new Set<string>(['req', 'msg', 'img', 'blob', 'loc', 'ack', 'got', 'bye', 'dec', 'typ', 'rx', 'seen', 'del', 'edit', 'dis'])

/** Cosa passa tra contatti salvati: messaggi, foto, video, vocali, reazioni, conferme. */
const CONTACT_PAYLOADS = new Set<string>(['msg', 'img', 'blob', 'ack', 'got', 'seen', 'typ', 'rx', 'del', 'edit', 'dis', 'cap', 'hb', 'kx', 'ft-req', 'ft-acc', 'ft-sdp', 'ft-end'])
/** I messaggi dei contatti si cercano sui relay fino a qualche giorno indietro (le buste NIP-17 hanno l'ora sfalsata fino a 2 giorni). */
const CONTACT_LOOKBACK_S = 4 * 24 * 3600

const toHexKey = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('')

class Session {
  private state: State
  private listeners = new Set<() => void>()

  private sk: Uint8Array | null = null
  private pk: string | null = null
  private pool: SimplePool | null = null
  private healthy = new Set<string>()
  private stopGeo: (() => void) | null = null
  private presenceSub: { close: () => void } | null = null
  private reportSub: { close: () => void } | null = null
  /** Segnalazioni ricevute: chiave segnalata → chi l'ha segnalata. */
  private reportsBy = new Map<string, Set<string>>()
  private typingSentAt = new Map<string, number>()
  private typingTimer: ReturnType<typeof setTimeout> | undefined
  private nearWatch: (() => void) | null = null
  private nearTimer: ReturnType<typeof setInterval> | undefined
  private myNearFix: (Fix & { at: number }) | null = null
  private theirNearFix = new Map<string, Fix & { at: number }>()
  private nearRef = new Map<string, number>() // distanza di riferimento per il verso (m)
  private verCodes = new Map<string, { code: string; exp: number; tries: number }>()
  private ticket: string | undefined
  private spotSub: { close: () => void } | null = null
  private spotCellNow: string | null = null
  private hiddenSpots = new Set<string>()
  private rlSent: { pk: string; slot: number } | null = null
  private rlSentTo = new Map<string, number>() // a chi ho scritto, e in quale giro
  private rlSkip = new Map<string, number>() // chi non ha risposto: saltato per un po'
  private rlMet = new Set<string>() // già incontrati con la roulette in questa sessione
  private repLoading = new Map<string, Promise<Reputation | null>>()
  private zoneSub: { close: () => void } | null = null
  private zoneDelSub: { close: () => void } | null = null
  private hiddenPosts = new Set<string>()
  private ogAnnouncedAt = new Map<string, number>()
  /** Annunci dei miei gruppi aperti (per cancellarli se elimino il gruppo). */
  private ogEventIds = new Map<string, string[]>()
  /** Gruppi aperti eliminati: si ignorano gli annunci precedenti. */
  private closedOg = new Map<string, number>()
  private inboxSub: { close: () => void } | null = null
  /** Messaggi dei contatti, indirizzati alla mia chiave profilo. */
  private contactSub: { close: () => void; pk: string } | null = null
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

  /** File e cartelle di qualsiasi dimensione, diretti tra i dispositivi. */
  readonly transfers = new Transfers({
    send: (to, p) => this.send(to, p),
    stunList: () => this.stunServers,
    onEnd: (x) => this.updateMsg(x.peer, x.fid, { end: x.phase as FileEnd }),
  })

  /** Chiamate di gruppo (solo audio): ogni coppia di partecipanti collegata direttamente. */
  /** Silent disco nei gruppi (vedi disco.ts). */
  readonly disco = new SilentDisco({
    send: (to, p) => this.send(to, p),
    me: () => this.pk,
    members: (gid) => {
      const c = this.state.convs[gid]
      return c?.group && c.status === 'active' ? this.otherMembers(c) : []
    },
    stunList: () => this.stunServers,
  })

  /** Onda di luce: la lancio io per tutto il gruppo (parte tra 5 secondi). */
  startLightWave(gid: string, mode: LightMode, pal: number, dur: number) {
    const c = this.state.convs[gid]
    if (!c?.group || c.status !== 'active') return
    const at = Date.now() + 5_000
    const seed = randomHex(8)
    const p: Payload = { t: 'g-lw', gid, at, dur, mode, pal, seed }
    this.toMembers(c, p)
    this.showLight(gid, at, dur, mode, pal, seed)
  }

  private showLight(gid: string, at: number, dur: number, mode: LightMode, pal: number, seed: string) {
    const g = this.state.convs[gid]?.group
    if (!g || !this.pk) return
    const idx = Math.max(0, g.members.findIndex((m) => m.pk === this.pk))
    lightwave.start({ gid, at, dur, mode, pal, seed, idx, n: g.members.length })
  }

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
  // Riapertura rapida (vedi warm.ts)
  private resumeTicket: string | undefined
  private wakeNext = false
  private cellFromCache = false
  private announceTimer: ReturnType<typeof setTimeout> | undefined
  private wokeBy = new Map<string, number>()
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
      biz: {},
      convs: {},
      blocked: [],
      remember: prefs.remember,
      radius: prefs.radius,
      geoError: null,
      nickSuffix: null,
      nickClash: null,
      savedChats: prefs.remember ? savedChatCount() : 0,
      available: prefs.available ?? null,
      typing: {},
      online: {},
      reports: {},
      reported: [],
      approach: {},
      board: [],
      zoneGroups: {},
      reputation: {},
      spots: [],
      found: loadFound(),
      spotAcc: null,
      roulette: null,
      beacons: {},
      safeLink: null,
      plans: [],
      openRequest: null,
      mode: 'person',
      shopReady: false,
      trips: [],
      room: [],
    }
    subscribeVault(() => this.subscribeContacts())
    // "Mostra quando sono online" cambiato: segnale subito (spento = "sono uscito").
    subscribeShowOnline(() => {
      if (!this.pk) return
      if (showOnline()) this.heartbeat(true)
      else for (const c of Object.values(this.state.convs)) if (c.status === 'active' && !c.group && !c.biz && !c.secret) void this.sendEphemeral(c.pubkey, { t: 'hb', on: false })
    })
  }

  // --- store minimale per React (useSyncExternalStore) ---
  subscribe = (fn: () => void) => {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }
  getState = () => this.state
  private set(patch: Partial<State>) {
    this.state = { ...this.state, ...patch }
    // Un ascoltatore in errore (interfaccia, notifiche) non deve fermare gli altri né chi aggiorna.
    this.listeners.forEach((fn) => {
      try {
        fn()
      } catch (e) {
        console.error('[DuePassiQui] ascoltatore', e)
      }
    })
    if (patch.convs || patch.blocked) this.scheduleSave()
  }

  // --- persistenza ---
  private saveTimer: ReturnType<typeof setTimeout> | undefined

  /** Si salvano le chat? Sempre per l'attività (i clienti tornano), per le persone a scelta. */
  private persists() {
    return this.state.remember || this.state.mode === 'shop'
  }

  private scheduleSave() {
    if (!this.persists() || !this.sk) return
    clearTimeout(this.saveTimer)
    this.saveTimer = setTimeout(() => this.saveNow(), 400)
  }

  private saveNow() {
    clearTimeout(this.saveTimer)
    if (!this.persists() || !this.sk) return
    // Le chat segrete non si salvano mai: né messaggi, né in coda, né file da cancellare.
    const secret = (k: string) => !!this.state.convs[k]?.secret || this.secrets.has(k)
    saveSession({
      sk: this.sk,
      convs: Object.fromEntries(Object.entries(this.state.convs).filter(([k]) => !secret(k))),
      blocked: this.state.blocked,
      seen: new Set([...this.seen].filter((k) => !secret(k.split(':')[0]) && !this.secretEnded.has(k.split(':')[0]))),
      outbox: [...this.outbox].filter(([, o]) => !secret(o.pubkey)).map(([mid, o]) => ({ mid, pubkey: o.pubkey, payload: o.payload })),
      goutbox: [...this.gOutbox].map(([mid, o]) => ({ mid, gid: o.gid, payload: o.payload, pending: [...o.pending] })),
      uploads: [...this.uploads].filter(([, u]) => !secret(u.pubkey)).map(([mid, u]) => ({
        mid, pubkey: u.pubkey, up: u.up, expiresAt: u.expiresAt,
      })),
      ...(this.ticket ? { ticket: this.ticket } : {}),
    })
  }

  /** Attiva/disattiva il salvataggio delle chat su questo dispositivo. */
  setRemember(remember: boolean) {
    this.set({ remember })
    savePrefs(this.prefs())
    if (remember) this.saveNow()
    else {
      clearSession()
      forgetLastCell()
      this.set({ savedChats: 0 })
    }
  }

  /** Sessione salvata da riprendere (chiave + chat). */
  hasSaved() {
    return this.state.remember && loadSession() !== null
  }

  // --- impostazioni ---
  private prefs(): Prefs {
    const { profile, extraRelays, remember, radius, available } = this.state
    return { profile, extraRelays, remember, radius, available }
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
    const peers = Object.fromEntries(Object.entries(this.peersNow()).filter(([, p]) => this.inRange(p)))
    this.peersBuf = null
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
  private inRange(p: { cell: string; radius: number }): boolean {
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
  /** `here`: l'app è attiva in un'altra scheda e l'utente sceglie di usarla in questa. */
  async activate(here = false, shop = false) {
    if (this.state.status !== 'idle' && this.state.status !== 'error') return
    if (shop) {
      const missing = shopMissing(shopConfig())
      if (missing) {
        this.set({ status: 'error', error: tr().shop.missing[missing], errorKind: null })
        return
      }
    } else if (!isValidNick(this.state.profile.nick)) {
      this.set({ status: 'error', error: tr().err.needNick })
      return
    } else if (!this.state.profile.description) {
      this.set({ status: 'error', error: tr().err.needDesc })
      return
    }
    if (!hasAccepted()) {
      this.set({ status: 'error', error: tr().err.needAdult })
      return
    }
    const epoch = ++this.epoch
    this.set({ status: 'probing', error: null, errorKind: null })
    const release = await acquireTabLock(here, () => this.onLockLost())
    if (epoch !== this.epoch) return release?.()
    if (!release) {
      this.set({ status: 'error', error: tr().err.otherTab, errorKind: 'otherTab' })
      return
    }
    this.releaseLock = release
    selectStore(shop)
    let saved: ReturnType<typeof loadSession>
    if (shop) {
      // Attività: chiave propria e stabile (il QR non cambia), chat salvate a parte.
      const hex = shopKey() ?? toHexKey(generateSecretKey())
      if (!shopKey()) saveShopKey(hex)
      saved = loadSession()
      if (saved && saved.sk !== hex) saved = null
      this.sk = fromHex(hex)
      this.set({ mode: 'shop', shopReady: false, radius: shopConfig().radius })
      setShopOpen(true)
    } else {
      // Sessione salvata (browser chiuso senza disattivarsi): stessa chiave, stesse chat.
      saved = this.state.remember ? loadSession() : null
      // Identità con reputazione (facoltativa): stessa chiave a ogni attivazione.
      const long = saved ? null : longKey(generateSecretKey)
      this.sk = saved ? fromHex(saved.sk) : long ? long.sk : generateSecretKey()
      this.set({ mode: 'person', shopReady: false })
    }
    this.pk = getPublicKey(this.sk)
    this.resumeTicket = saved?.ticket
    // Ripresa di una sessione salvata: al primo annuncio chi è in zona si riannuncia subito.
    this.wakeNext = !!saved
    this.prepareTicket(epoch)
    if (!shop) this.loadSafeLink()
    this.pool = new SimplePool({ enablePing: true, enableReconnect: true })
    fastReconnect(this.pool)
    this.seen = new Set(saved?.seen ?? [])
    this.leftAt.clear()
    this.inboxOf.clear()
    this.set({
      status: 'probing', error: null, geoError: null, peers: {}, biz: {}, cell: null, net: EMPTY_NET, savedChats: 0,
      nickSuffix: null, nickClash: null,
      convs: saved?.convs ?? {}, blocked: saved?.blocked ?? [],
    })

    // 1. Verifica dei relay: chi non inoltra/conserva gli eventi viene saltato da tutti allo stesso modo.
    // Verificati da poco (riapertura dell'app): si parte subito da quell'esito e si ricontrolla in
    // background, invece di aspettare il relay più lento.
    const pools = uniq([...PRESENCE_POOL, ...INBOX_POOL])
    const cached = cachedHealth(pools)
    if (cached) {
      this.healthy = cached
      const pool = this.pool
      void probeRelays(pool, PRESENCE_POOL, INBOX_POOL).then((h) => {
        if (epoch !== this.epoch || !h.size) return
        this.healthy = h
        saveHealth(pools, h)
      })
    } else {
      this.healthy = await probeRelays(this.pool, PRESENCE_POOL, INBOX_POOL)
      if (epoch !== this.epoch) return
      if (this.healthy.size) saveHealth(pools, this.healthy)
    }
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
    this.flushLink()
    this.subscribeInbox()
    this.subscribeContacts()
    if (saved) this.restorePending(saved)
    this.saveNow()

    // 3. Posizione → zona → relay di presenza. Senza posizione le chat continuano a funzionare.
    // L'attività invece sta ferma dove è il negozio.
    if (shop) void this.placeShop(epoch)
    else {
      this.startGeo(epoch)
      // Mentre il GPS si scalda (su iPhone anche parecchi secondi): ultima zona, se recente.
      const recent = this.state.remember ? lastCell() : null
      if (recent) void this.useCell(recent, epoch, true)
    }

    window.addEventListener('pagehide', this.onPageHide)
    document.addEventListener('visibilitychange', this.onVisibility)
    // Segnale di presenza alle chat attive, solo con l'app in primo piano.
    this.timers.push(window.setInterval(() => document.visibilityState === 'visible' && this.heartbeat(true), HEARTBEAT_MS))
    window.addEventListener('online', this.resume)
    window.addEventListener('pageshow', this.onPageShow)

    this.timers.push(
      window.setInterval(() => this.publishPresence(), PRESENCE_INTERVAL_MS),
      window.setInterval(() => this.prunePeers(), 5_000),
      window.setInterval(() => this.sweepExpired(), 1_000),
    )
    if (!shop) {
      this.timers.push(
        window.setInterval(() => this.pruneZone(), 30_000),
        window.setInterval(() => this.rouletteTick(), 3_000),
      )
    }
  }

  // ---------- Modalità attività ----------

  /** Il negozio si annuncia dalla sua posizione fissa, non da quella del dispositivo. */
  private async placeShop(epoch: number) {
    const place = shopConfig().place
    if (!place) return
    const cell = cellOf({ lat: place.lat, lon: place.lon, acc: 0 })
    const { presence, listen } = await this.presenceRelaysFor(cell)
    if (epoch !== this.epoch) return
    this.set({ cell, status: 'online', geoError: null, net: { ...this.state.net, presence, listen } })
    this.subscribePresence()
    this.publishPresence()
  }

  /** Scheda dell'attività modificata col negozio aperto: nuovo annuncio subito. */
  shopUpdated() {
    if (this.state.mode !== 'shop' || !this.pool) return
    const cfg = shopConfig()
    const cell = cfg.place ? cellOf({ lat: cfg.place.lat, lon: cfg.place.lon, acc: 0 }) : null
    if (cfg.radius !== this.state.radius || (cell && cell !== this.state.cell)) {
      this.set({ radius: cfg.radius })
      void this.placeShop(this.epoch)
    } else this.publishPresence()
  }

  /** Link (e QR) che apre la chat con l'attività, anche da lontano. */
  shopLink(): string | null {
    if (this.state.mode !== 'shop' || !this.pk) return null
    const { info } = shopConfig()
    return this.linkBase() + bizLinkHash(this.pk, info.kind, info.name)
  }

  /**
   * Chiude il negozio: sparisce subito dall'elenco in zona. Le chat restano (salvate): i clienti
   * possono scrivere anche a negozio chiuso, i messaggi si leggono alla riapertura.
   */
  async closeShop() {
    if (this.state.mode !== 'shop') return
    await Promise.race([Promise.allSettled(this.publishPresence(true)), new Promise((r) => setTimeout(r, 2000))])
    this.saveNow()
    setShopOpen(false)
    this.teardown()
    selectStore(false)
    this.set({
      status: 'idle', error: null, errorKind: null, mode: 'person', shopReady: false, radius: loadPrefs().radius,
      peers: {}, biz: {}, convs: {}, blocked: [], cell: null, net: EMPTY_NET, savedChats: this.state.remember ? savedChatCount() : 0,
    })
  }

  /** Nuovo cliente (o cliente che torna): si accetta sempre e si saluta. */
  private shopRequest(from: string, p: Extract<Payload, { t: 'req' }>) {
    if (this.isBlocked(from)) return
    const conv = this.state.convs[from]
    const at = Date.now()
    this.noteInbox(from, p.ib)
    const profile = { nick: p.n, description: p.d, tags: p.tags }
    const wasActive = conv?.status === 'active'
    if (conv) this.updateConv(from, { status: 'active', profile })
    else this.setConv({ pubkey: from, status: 'active', profile, messages: [], unread: 0, updatedAt: at })
    if (!wasActive) this.pushMsg(from, { id: localId(), at, from: 'system', kind: 'text', text: tr().shop.newCustomer })
    if (p.text) this.pushMsg(from, { id: localId(), at, from: 'them', kind: 'text', text: p.text })
    // Cliente nuovo senza messaggio (il caso tipico): si segna comunque, così al bancone suona l'avviso.
    else if (!wasActive) this.updateConv(from, { unread: (this.state.convs[from]?.unread ?? 0) + 1 })
    void this.send(from, { t: 'acc' })
    if (wasActive) return
    const cfg = shopConfig()
    this.sendText(from, cfg.greeting || tr().shop.defaultGreeting(cfg.info.name))
  }

  private startGeo(epoch: number) {
    this.stopGeo?.()
    this.stopGeo = watchFix(
      (fix) => void this.onFix(fix, epoch),
      (err) => {
        if (epoch !== this.epoch) return
        // Ero visibile solo grazie alla zona ricordata e il GPS non risponde: meglio sparire.
        if (this.cellFromCache) {
          this.cellFromCache = false
          this.publishPresence(true)
          this.set({ geoError: err, cell: null, status: 'locating', peers: {}, biz: {} })
          return
        }
        this.set({ geoError: err })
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
    if (this.state.mode === 'shop') return this.closeShop()
    this.calls.hangup()
    this.groupCalls.leave()
    this.transfers.closeAll()
    this.heartbeat(false)
    this.kems.clear()
    this.knowsMine.clear()
    forgetPq()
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
    forgetLastCell()
    this.teardown()
    this.set({
      status: 'idle', error: null, peers: {}, biz: {}, convs: {}, blocked: [], cell: null, net: EMPTY_NET, savedChats: 0,
      nickSuffix: null, nickClash: null, reputation: {}, spots: [], spotAcc: null, roulette: null, beacons: {},
    })
  }

  /** Un'altra scheda ha scelto "Usa qui": questa si ferma (chat e chiave restano salvate). */
  private onLockLost() {
    if (this.state.status === 'idle' || this.state.status === 'error') return
    if (this.state.remember) this.saveNow()
    this.releaseLock = null
    this.teardown()
    this.set({ status: 'error', error: tr().err.movedTab, errorKind: 'movedTab', peers: {}, biz: {}, cell: null, net: EMPTY_NET })
  }

  private teardown() {
    this.epoch++
    this.secrets.forEach((x) => x.keys && wipe(x.keys))
    this.secrets.clear()
    if (Object.values(this.state.convs).some((c) => c.secret)) {
      this.set({ convs: Object.fromEntries(Object.entries(this.state.convs).filter(([, c]) => !c.secret)) })
    }
    this.releaseLock?.()
    this.releaseLock = null
    window.removeEventListener('pagehide', this.onPageHide)
    document.removeEventListener('visibilitychange', this.onVisibility)
    window.removeEventListener('online', this.resume)
    window.removeEventListener('pageshow', this.onPageShow)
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
    this.reportSub?.close()
    this.reportSub = null
    this.stopNearWatch()
    this.zoneSub?.close()
    this.zoneSub = null
    this.zoneDelSub?.close()
    this.zoneDelSub = null
    this.ogAnnouncedAt.clear()
    this.theirNearFix.clear()
    this.verCodes.clear()
    this.repLoading.clear()
    clearTimeout(this.repTimer)
    this.repTimer = undefined
    this.repQueue.forEach((resolve) => resolve(null))
    this.repQueue.clear()
    clearTimeout(this.peersTimer)
    this.peersTimer = undefined
    clearTimeout(this.announceTimer)
    this.announceTimer = undefined
    this.wokeBy.clear()
    this.cellFromCache = false
    clearTimeout(this.wrapTimer)
    this.wrapTimer = undefined
    this.wrapQueue = []
    this.peersBuf = null
    this.ticket = undefined
    this.spotSub?.close()
    this.spotSub = null
    this.spotCellNow = null
    this.roomSub?.close()
    this.roomSub = null
    this.roomCellNow = null
    this.tripSub?.close()
    this.tripSub = null
    this.rlSent = null
    this.rlSentTo.clear()
    this.rlSkip.clear()
    this.reportsBy.clear()
    this.typingSentAt.clear()
    clearTimeout(this.typingTimer)
    this.inboxSub?.close()
    this.inboxSub = null
    this.contactSub?.close()
    this.contactSub = null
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
    if (this.persists()) {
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
    if (document.visibilityState === 'hidden') {
      this.hiddenAt = Date.now()
      this.heartbeat(false) // esco: chi ho in chat lo vede subito
    } else {
      if (this.hiddenAt && Date.now() - this.hiddenAt > RESUME_AFTER_HIDDEN_MS) this.resume()
      this.heartbeat(true)
    }
  }

  /** Pagina ripristinata dalla cache del browser (iOS lo fa con le app sulla schermata Home). */
  private onPageShow = (e: PageTransitionEvent) => {
    if (e.persisted) this.resume()
  }

  /**
   * "Svegliati": connessioni riaperte, chat riascoltate, nuovo annuncio con il segnale di ritorno
   * (chi è in zona si riannuncia subito). Lo usa il tocco sulla pillola di stato nell'app installata.
   */
  refresh() {
    this.resume()
  }

  private resume = () => {
    if (!this.pool || !this.pk) return
    this.wakeNext = true
    // Connessioni morte durante il background (frequente con l'app sulla schermata Home):
    // riaperte subito invece di aspettare il ping; le sottoscrizioni ripartono da sole.
    void healRelays(this.pool)
    this.subscribeInbox()
    this.subscribeContacts(true)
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
    this.onSpotFix(fix)
    this.cellFromCache = false
    await this.useCell(cellOf(fix), epoch)
  }

  /** Zona trovata (dal GPS o, alla riapertura, l'ultima usata): relay, ascolto, annuncio. */
  private async useCell(cell: string, epoch: number, fromCache = false) {
    // Stessa zona e già visibile: niente da fare. Se invece non risultavo ancora visibile (es.
    // "Riprova" dopo un errore), la posizione si usa comunque.
    if (cell === this.state.cell && this.state.status === 'online') return
    // La zona ricordata non deve sovrascrivere quella vera, se il GPS è arrivato prima.
    if (fromCache && this.state.cell) return
    const { presence, listen } = await this.presenceRelaysFor(cell)
    if (epoch !== this.epoch || (fromCache && this.state.cell)) return
    if (fromCache) this.cellFromCache = true
    this.set({ cell, status: 'online', geoError: null, net: { ...this.state.net, presence, listen } })
    if (!fromCache && this.state.remember && this.state.mode === 'person') saveLastCell(cell)
    this.subscribePresence()
    this.publishPresence()
  }

  private subscribePresence() {
    if (!this.pool || !this.state.cell) return
    this.presenceSub?.close()
    this.presenceSub = this.pool.subscribe(
      this.state.net.listen,
      {
        kinds: [KIND_PRESENCE, KIND_BIZ],
        '#g': areaOf(this.state.cell, this.state.radius, listenPrecision(this.state.radius)),
        '#t': [APP_TAG],
      },
      { onevent: safeEv('presence', (ev) => (ev.kind === KIND_BIZ ? this.onBiz(ev) : this.onPresence(ev))) },
    )
    if (this.state.mode === 'shop') return // al negozio servono solo gli arrivi in zona
    this.subscribeReports()
    this.subscribeZone()
    this.subscribeSpots()
    this.subscribeRoom()
    this.subscribeTrips()
  }

  /** Cresce a ogni annuncio d'uscita: un annuncio ancora in calcolo non deve farci ricomparire. */
  private presenceGen = 0
  private presenceMining = false
  private presenceAgain = false

  /**
   * Annuncio di presenza. Il proof-of-work si calcola nel worker (pow.ts) e l'annuncio parte
   * appena pronto; quello d'uscita invece subito, perché alla chiusura il browser non aspetta.
   */
  private publishPresence(leave = false): Promise<string>[] {
    if (!this.pool || !this.sk || !this.pk || !this.state.cell) return []
    const shop = this.state.mode === 'shop'
    // Attività senza biglietto: l'annuncio verrebbe scartato. Parte appena il biglietto è pronto.
    if (shop && !leave && !this.ticket) return []
    const pow = shop ? BIZ_POW : POW_DIFFICULTY
    this.lastPresenceAt = Date.now()
    if (leave) {
      this.presenceGen++
      this.presenceAgain = false
      return this.sendPresence(mineNow(this.presenceTemplate(true), pow))
    }
    if (!shop) this.announceOpenGroups()
    // Già in calcolo: si ripete dopo, con i dati aggiornati (nickname, disponibilità…).
    if (this.presenceMining) {
      this.presenceAgain = true
      return []
    }
    this.presenceMining = true
    const gen = this.presenceGen
    const sk = this.sk
    void mine(this.presenceTemplate(false), pow)
      .then((mined) => {
        if (gen === this.presenceGen && this.sk === sk) this.sendPresence(mined)
      })
      .catch((e) => console.warn('[DuePassiQui] annuncio non inviato', e))
      .finally(() => {
        this.presenceMining = false
        if (!this.presenceAgain) return
        this.presenceAgain = false
        if (gen === this.presenceGen) this.publishPresence()
      })
    return []
  }

  private presenceTemplate(leave: boolean) {
    const cell = this.state.cell!
    const now = Math.floor(Date.now() / 1000)
    if (this.state.mode === 'shop') {
      const cfg = shopConfig()
      const ib = this.state.net.inbox.filter((u) => INBOX_POOL.includes(u))
      return {
        kind: KIND_BIZ,
        pubkey: this.pk!,
        created_at: now,
        tags: bizTags(cell, now, Math.ceil(PEER_TTL_MS / 1000)),
        content: leave ? bizLeaveContent() : bizContent(cfg.info, cfg.radius, ib, this.ticket ?? ''),
      }
    }
    return {
      kind: KIND_PRESENCE,
      pubkey: this.pk!,
      created_at: now,
      tags: [
        ['g', cell], // zona ~1 km: per chi cerca entro 1-2 km
        ['g', cell.slice(0, 5)], // zona ~5 km: per chi cerca entro 5-10 km
        ['g', cell.slice(0, 4)], // zona ~20-40 km: per chi cerca entro 20 km
        ['t', APP_TAG],
        ['expiration', String(now + Math.ceil(PEER_TTL_MS / 1000))],
      ],
      content: leave
        ? leaveContent()
        : presenceContent(
            this.publicProfile(), this.state.radius, this.state.net.inbox.filter((u) => INBOX_POOL.includes(u)),
            this.state.available, 0, this.ticket, this.isLongIdentity(),
            !!this.state.roulette && this.state.roulette.until > Date.now(),
            this.takeWake(),
          ),
    }
  }

  private sendPresence(mined: { kind: number; created_at: number; tags: string[][]; content: string }): Promise<string>[] {
    if (!this.pool || !this.sk) return []
    const ev = finalizeEvent(
      { kind: mined.kind, created_at: mined.created_at, tags: mined.tags, content: mined.content },
      this.sk,
    )
    const pubs = this.pool.publish(this.state.net.presence, ev)
    pubs.forEach((p) => p.catch(() => {}))
    return pubs
  }

  // Con molte persone in zona arrivano decine di annunci al secondo: l'elenco si aggiorna subito
  // in memoria (peersNow) ma si ridisegna al massimo una volta al secondo (0,3 s se sono poche).
  private peersBuf: Record<string, Presence> | null = null
  private peersTimer: ReturnType<typeof setTimeout> | undefined

  private peersNow(): Record<string, Presence> {
    return this.peersBuf ?? this.state.peers
  }

  private setPeers(peers: Record<string, Presence>) {
    this.peersBuf = peers
    if (this.peersTimer) return
    const ms = Object.keys(peers).length > 30 ? 1_000 : 300
    this.peersTimer = setTimeout(() => this.flushPeers(), ms)
  }

  private flushPeers() {
    clearTimeout(this.peersTimer)
    this.peersTimer = undefined
    if (!this.peersBuf) return
    const peers = this.peersBuf
    this.peersBuf = null
    this.set({ peers })
  }

  private onPresence(ev: NostrEvent) {
    if (ev.pubkey === this.pk || this.isBlocked(ev.pubkey)) return
    const p = parsePresence(ev, Math.floor(Date.now() / 1000))
    if (!p) return
    // Senza biglietto d'ingresso (dopo il periodo di transizione): annuncio ignorato.
    if (!('gone' in p) && !p.ticket && Date.now() >= TICKET_REQUIRED_FROM) return
    if ('gone' in p) {
      if ((this.leftAt.get(p.pubkey) ?? 0) >= p.at) return
      this.leftAt.set(p.pubkey, p.at)
      if (this.peersNow()[p.pubkey]) {
        const peers = { ...this.peersNow() }
        delete peers[p.pubkey]
        this.setPeers(peers)
      }
      return
    }
    if ((this.leftAt.get(p.pubkey) ?? 0) >= p.at) return // annuncio ripetuto dopo l'uscita
    const prev = this.peersNow()[p.pubkey]
    if (!this.inRange(p)) {
      // Fuori distanza (per me o per lei/lui): non compare, e sparisce se c'era.
      if (prev) {
        const peers = { ...this.peersNow() }
        delete peers[p.pubkey]
        this.setPeers(peers)
      }
      return
    }
    if (prev && prev.at > p.at) return // a parità di secondo si accetta: può essere un cambio di nickname o profilo
    if (prev && prev.at === p.at && JSON.stringify(prev) === JSON.stringify(p)) return // stesso annuncio da più relay
    this.noteInbox(p.pubkey, p.inbox)
    this.setPeers({ ...this.peersNow(), [p.pubkey]: p })
    // Solo per chi rinnova l'annuncio (è attivo): un annuncio vecchio ripetuto da un relay
    // ("fantasma" di una sessione chiusa) non deve far cambiare nickname.
    if (prev && p.at > prev.at && this.state.mode !== 'shop') this.checkNickClash(p)
    // Nuovo arrivato, o appena tornato (app riaperta): ci annunciamo subito, così ci vede senza
    // aspettare il prossimo giro. Al ritorno rispondiamo al massimo ogni 20 s alla stessa chiave.
    if (!prev) this.announceSoon()
    else if (p.wake && Date.now() - (this.wokeBy.get(p.pubkey) ?? 0) > 20_000) {
      this.wokeBy.set(p.pubkey, Date.now())
      if (this.wokeBy.size > 500) this.wokeBy.clear()
      this.announceSoon()
    }
  }

  /**
   * Annuncio a breve: subito se l'ultimo è di più di 1 s fa, altrimenti appena passa. Subito
   * davvero, senza timer: nelle schede in background il browser li rimanda anche di molti secondi.
   * Che tutta la zona non risponda nello stesso istante lo garantisce già il proof-of-work, che
   * richiede a ciascuno un tempo diverso.
   */
  private announceSoon() {
    if (this.announceTimer) return
    const wait = 1_000 - (Date.now() - this.lastPresenceAt)
    if (wait <= 0) return void this.publishPresence()
    this.announceTimer = setTimeout(() => {
      this.announceTimer = undefined
      this.publishPresence()
    }, wait)
  }

  /** Il prossimo annuncio porta il segnale di ritorno (una volta sola). */
  private takeWake(): boolean {
    const w = this.wakeNext
    this.wakeNext = false
    return w
  }

  private onBiz(ev: NostrEvent) {
    if (ev.pubkey === this.pk || this.isBlocked(ev.pubkey)) return
    const b = parseBiz(ev, Math.floor(Date.now() / 1000))
    if (!b) return
    const prev = this.state.biz[b.pubkey]
    if (prev && prev.at > b.at) return
    if ('gone' in b || !this.inRange(b)) {
      if (prev) {
        const biz = { ...this.state.biz }
        delete biz[b.pubkey]
        this.set({ biz })
      }
      return
    }
    if (prev && prev.at === b.at) return // stesso annuncio da più relay
    this.noteInbox(b.pubkey, b.inbox)
    // Chat già aperta (anche da un QR): indirizzo e orari aggiornati.
    const conv = this.state.convs[b.pubkey]
    if (conv?.biz && (conv.biz.address !== b.address || conv.biz.hours !== b.hours || conv.biz.kind !== b.kind)) {
      this.updateConv(b.pubkey, { biz: this.bizInfo(b) })
    }
    this.set({ biz: { ...this.state.biz, [b.pubkey]: b } })
  }

  /** Scrivi a un'attività: la chat parte subito (il bot accetta da solo). */
  async contactBiz(pubkey: string) {
    const b = this.state.biz[pubkey]
    if (!b) return
    // La chat nasce subito (prima dell'invio): l'etichetta di attività va messa prima che
    // arrivino saluto e risposte rapide, che senza non si mostrano.
    const sent = this.state.convs[pubkey]
      ? null
      : this.requestChat(pubkey, '', { profile: { nick: b.name, description: b.description, tags: b.tags }, ib: b.inbox })
    if (this.state.convs[pubkey]) this.updateConv(pubkey, { biz: this.bizInfo(b) })
    await sent
  }

  private bizInfo(b: Biz): NonNullable<Conv['biz']> {
    return { kind: b.kind, ...(b.address ? { address: b.address } : {}), ...(b.hours ? { hours: b.hours } : {}) }
  }

  private prunePeers() {
    const now = Date.now()
    const biz = Object.fromEntries(Object.entries(this.state.biz).filter(([, b]) => now - b.at < PEER_TTL_MS && this.inRange(b)))
    if (Object.keys(biz).length !== Object.keys(this.state.biz).length) this.set({ biz })
    const peers = Object.fromEntries(
      // Annuncio scaduto, oppure fuori distanza dopo uno spostamento.
      Object.entries(this.peersNow()).filter(([, p]) => now - p.at < PEER_TTL_MS && this.inRange(p)),
    )
    if (Object.keys(peers).length !== Object.keys(this.peersNow()).length) this.setPeers(peers)
  }

  // --- messaggi privati: ricezione ---
  private subscribeInbox() {
    if (!this.pool || !this.pk) return
    this.inboxSub?.close()
    // La chiave è nuova a ogni sessione: tutto ciò che arriva a questo pubkey è per noi.
    this.inboxSub = this.pool.subscribe(
      this.state.net.inbox,
      { kinds: [1059, KIND_EPHEMERAL_WRAP], '#p': [this.pk] },
      { onevent: safeEv('wrap', (ev) => this.onWrap(ev)) },
    )
  }

  /**
   * Messaggi dei contatti: arrivano alla mia chiave profilo, sui relay calcolati da quella chiave
   * (chi mi scrive li calcola allo stesso modo). Solo con il profilo salvato attivo.
   */
  private async subscribeContacts(again = false) {
    const pk = vaultPub()
    if (!this.pool || !this.pk || this.state.mode === 'shop' || !pk) {
      this.contactSub?.close()
      this.contactSub = null
      return
    }
    if (this.contactSub?.pk === pk && !again) return
    this.contactSub?.close()
    const pool = this.pool
    const holder = { pk, close: () => {} }
    this.contactSub = holder
    const relays = await this.contactRelays(pk)
    if (this.contactSub !== holder || this.pool !== pool) return
    const sub = pool.subscribe(
      relays,
      { kinds: [1059, KIND_EPHEMERAL_WRAP], '#p': [pk], since: Math.floor(Date.now() / 1000) - CONTACT_LOOKBACK_S },
      { onevent: safeEv('wrap', (ev) => this.onWrap(ev)) },
    )
    holder.close = () => sub.close()
  }

  /** Dove ricevono i messaggi i contatti: dipende solo dalla chiave profilo (più i miei relay aggiunti). */
  private async contactRelays(pk: string): Promise<string[]> {
    return uniq([...(await this.keyRelays(pk, INBOX_POOL)), ...this.state.extraRelays])
  }

  /**
   * Freno contro le inondazioni: aprire una busta costa calcolo (decifratura), e chiunque conosca
   * la mia chiave può mandarne. Si aprono al massimo WRAP_BUDGET buste al secondo; le altre
   * aspettano in coda (riaprendo l'app i relay ne consegnano molte insieme, e sono legittime).
   * Oltre WRAP_QUEUE_MAX in attesa si scartano: è un'inondazione.
   */
  private wrapTimes: number[] = []
  private wrapQueue: NostrEvent[] = []
  private wrapTimer: ReturnType<typeof setTimeout> | undefined

  private onWrap(wrap: NostrEvent) {
    if (!this.sk || this.seen.has(wrap.id)) return
    const now = Date.now()
    this.wrapTimes = this.wrapTimes.filter((t) => now - t < 1_000)
    if (this.wrapTimes.length >= WRAP_BUDGET || this.wrapQueue.length) {
      if (this.wrapQueue.length < WRAP_QUEUE_MAX && !this.wrapQueue.some((w) => w.id === wrap.id)) this.wrapQueue.push(wrap)
      if (!this.wrapTimer) this.wrapTimer = setTimeout(() => this.drainWraps(), 250)
      return
    }
    this.wrapTimes.push(now)
    this.openWrap(wrap)
  }

  private drainWraps() {
    this.wrapTimer = undefined
    const now = Date.now()
    this.wrapTimes = this.wrapTimes.filter((t) => now - t < 1_000)
    while (this.wrapQueue.length && this.wrapTimes.length < WRAP_BUDGET) {
      this.wrapTimes.push(now)
      this.openWrap(this.wrapQueue.shift()!)
    }
    if (this.wrapQueue.length) this.wrapTimer = setTimeout(() => this.drainWraps(), 250)
  }

  private openWrap(wrap: NostrEvent) {
    if (!this.sk || this.seen.has(wrap.id)) return
    this.seen.add(wrap.id)
    const mine = vaultPub()
    if (mine && wrap.tags.some((t) => t[0] === 'p' && t[1] === mine)) return this.openContactWrap(wrap)
    let rumor
    try {
      rumor = unwrapAny(wrap, this.sk) // verifica anche che il mittente non sia falsificato
    } catch {
      return
    }
    if (rumor.kind !== 14 || this.seen.has(rumor.id)) return
    this.seen.add(rumor.id)
    const from = rumor.pubkey
    if (from === this.pk || this.isBlocked(from)) return
    const payload = this.openContent(rumor.content, from, false)
    if (!payload || !this.fresh(payload, rumor.created_at)) return
    // Un messaggio che manda in errore il gestore si scarta: la coda dei messaggi non si ferma.
    try {
      this.onPayload(from, payload)
    } catch (e) {
      console.warn('[DuePassiQui] messaggio scartato', e)
    }
  }

  /** Busta per la mia chiave profilo: passa solo da chi ho salvato tra i contatti. */
  private openContactWrap(wrap: NostrEvent) {
    const sk = vaultKey()
    if (!sk || contactSeen(wrap.id)) return
    let rumor
    try {
      rumor = unwrapAny(wrap, sk)
    } catch {
      return
    }
    // Le buste effimere non tornano: non serve ricordarle (e non spingono fuori quelle vere).
    if (wrap.kind !== KIND_EPHEMERAL_WRAP) markContactSeen(wrap.id)
    if (rumor.kind !== 14) return
    const from = rumor.pubkey
    const c = getContact(from)
    if (!c || from === vaultPub() || this.isBlocked(from)) return
    const payload = this.openContent(rumor.content, from, true)
    if (!payload || !CONTACT_PAYLOADS.has(payload.t) || !this.fresh(payload, rumor.created_at)) return
    const conv = this.state.convs[from]
    if (conv && !conv.contact) return
    // Una conferma o un "sta scrivendo" non riaprono una chat chiusa: un messaggio sì.
    if (!conv && !('mid' in payload && ['msg', 'img', 'blob'].includes(payload.t))) return
    if (!conv) this.openContact(from)
    try {
      this.onPayload(from, payload)
    } catch (e) {
      console.warn('[DuePassiQui] messaggio scartato', e)
    }
  }

  private onPayload(from: string, p: Payload, trustChecked = false) {
    if (this.state.mode === 'shop') {
      // L'attività parla solo in chat: niente gruppi, chat segrete, chiamate, roulette, posizione dal vivo.
      if (!SHOP_PAYLOADS.has(p.t)) return
      if (p.t === 'req') return this.shopRequest(from, p)
    }
    if (isGroupPayload(p)) return this.onGroupPayload(from, p)
    if (p.t === 'sx' || p.t === 'sx-req' || p.t === 'sx-acc' || p.t === 'sx-end') {
      void this.onSecret(from, p).catch((e) => console.warn('[DuePassiQui] chat segreta', e))
      return
    }
    const conv = this.state.convs[from]
    if (conv?.group) return // una chiave di gruppo non è una persona
    const at = Date.now()
    if (p.t === 'hb') return this.onHeartbeat(from, p.on)
    if (p.t === 'kx') return // la chiave ML-KEM era nella busta: già presa
    // Qualsiasi cosa arrivi da chi ho in chat dice che è online.
    if (conv?.status === 'active') this.markAlive(from)

    // "Richieste solo da chi è stato incontrato di persona": prima si leggono gli attestati.
    if (p.t === 'req' && !conv && trust().verifiedRequests && !trustChecked && p.inv !== this.inviteCode()) {
      void this.lookupRep(from).then((rep) => {
        if ((rep?.count ?? 0) >= 1) this.onPayload(from, p, true)
      })
      return
    }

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
      // Ha usato il mio invito personale (QR o link): la chat si apre subito.
      if (p.inv && p.inv === this.inviteCode()) {
        this.setConv({
          pubkey: from, status: 'active', profile: { nick: p.n, description: p.d, tags: p.tags },
          messages: [
            { id: localId(), at, from: 'system', kind: 'text', text: tr().invite.joined(p.n) },
            ...(p.text ? [{ id: localId(), at, from: 'them' as const, kind: 'text' as const, text: p.text }] : []),
          ],
          unread: 1, updatedAt: at,
        })
        void this.send(from, { t: 'acc' })
        return
      }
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

    // Roulette: la chat nasce dall'abbinamento reciproco, senza richiesta.
    if (p.t === 'rl') return this.onRoulette(from, p)

    if (!conv) return

    // File: proposta nella chat, poi i dati vanno diretti tra i dispositivi.
    if (p.t === 'ft-req' || p.t === 'ft-acc' || p.t === 'ft-sdp' || p.t === 'ft-end') {
      if (conv.status !== 'active' || conv.group || conv.biz || conv.secret) return
      // Cartella su un dispositivo che non può salvarla (telefono): si rifiuta da soli.
      if (p.t === 'ft-req' && p.n && !canReceiveFolder()) {
        void this.send(from, { t: 'ft-end', fid: p.fid, reason: 'decline' })
        this.pushMsg(from, { id: localId(), at, from: 'system', kind: 'text', text: tr().files.noFolderHere(p.name) })
        return
      }
      const x = this.transfers.onPayload(from, p)
      if (x) {
        this.pushMsg(from, { id: x.fid, at, from: 'them', kind: 'file', name: x.name, size: x.size, mime: x.mime, ...(x.count ? { count: x.count } : {}) })
      }
      return
    }

    // Chiamate: solo nelle chat attive. Audio e video poi vanno diretti tra i telefoni.
    if (p.t === 'call' || p.t === 'call-ans' || p.t === 'call-end' || p.t === 'call-scr') {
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
        this.endSecretsWith(from, false)
        this.cancelOutbox(from)
        this.calls.endWith(from)
        this.transfers.endWith(from)
        this.dropApproach(from)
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
      case 'rx':
        if (conv.status === 'active') this.applyReaction(from, p.mid, from, p.e)
        return
      case 'dis':
        if (conv.status === 'active') this.applyDisappear(from, p.s, from)
        return
      case 'del':
        if (conv.status === 'active') this.applyDelete(from, p.mid, from)
        return
      case 'edit':
        if (conv.status === 'active') this.applyEdit(from, p.mid, from, p.text)
        return
      case 'typ':
        if (conv.status === 'active') this.noteTyping(from, from, p.at)
        return
      case 'meet-r':
        if (conv.status === 'active') this.applyMeetAnswer(from, p.mid, from, p.ok)
        return
      case 'near':
        if (conv.status === 'active') this.onNear(from, p.on, p.exp)
        return
      case 'near-u':
        if (conv.status === 'active') this.onNearUpdate(from, p)
        return
      case 'ver-c':
        if (conv.status === 'active') this.onVerifyCode(from, p.code)
        return
      case 'ver-ok':
        if (conv.status === 'active') this.onVerifyResult(from, p.ok)
        return
      case 'faro':
        if (conv.status === 'active') this.onBeacon(from, p.on)
        return
      case 'card':
        if (conv.status === 'active') this.onCard(from, p.pk, p.n, p.k)
        return
      case 'cap':
        if (conv.status === 'active' && conv.caps?.dir !== p.dir) this.updateConv(from, { caps: { dir: p.dir } })
        return
      case 'safe':
      case 'safe-u':
      case 'safe-sos':
        if (conv.status === 'active') this.onSafe(from, p)
        return
      case 'help':
        if (conv.status === 'active' && conv.verified) this.onHelp(from, p)
        return
      case 'rl-k':
        if (conv.status === 'active') this.onRouletteKeep(from, p.keep)
        return
    }

    // Contenuti: solo in chat attive. Conferma sempre (anche i doppioni: l'ack precedente può essersi perso).
    if (conv.status !== 'active') return
    void this.send(from, { t: 'ack', mid: p.mid })
    const key = `${from}:${p.mid}`
    if (this.seen.has(key)) return
    this.seen.add(key)

    this.clearTyping(from, from)
    if (p.t === 'msg') this.pushMsg(from, { id: p.mid, at, from: 'them', kind: 'text', text: p.text, ...(conv.biz && p.qr ? { qr: p.qr } : {}), ...(p.rp ? { reply: p.rp } : {}) })
    if (p.t === 'menu' && conv.biz) this.pushMsg(from, { id: p.mid, at, from: 'them', kind: 'menu', cat: p.cat })
    if (p.t === 'meet') this.pushMsg(from, { id: p.mid, at, from: 'them', ...meetFields(p), answers: { [from]: true } }) // chi propone c'è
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
    const pdf = p.mime === PDF_MIME
    // Documenti solo dalle attività: da una persona qualunque un PDF è un rischio inutile.
    if (pdf && (author || !this.state.convs[from]?.biz)) return
    const media = pdf ? 'pdf' : isVideoMime(p.mime) ? 'video' : isAudioMime(p.mime) ? 'audio' : 'image'
    this.pushMsg(from, {
      id: p.mid, at: Date.now(), from: 'them', kind: 'media', media, state: 'loading', progress: 0, gif: p.mime === GIF_MIME,
      ...(pdf ? { name: p.name ?? 'menu.pdf', size: p.size - 16 } : {}),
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
      const duration = media === 'video' ? (await probeVideo(blob)).duration : media === 'audio' ? p.dur : undefined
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
    const sx = this.secrets.get(to)
    if (sx) return this.sendSecret(sx, p)
    if (this.state.convs[to]?.secret) return false // chat segreta finita: niente in chiaro
    const pool = this.pool
    const contact = !!this.state.convs[to]?.contact
    const sk = contact ? vaultKey() : this.sk
    if (!sk || (contact && !CONTACT_PAYLOADS.has(p.t))) return false
    const wrap = nip17.wrapEvent(sk, { publicKey: to }, this.envelope(to, p, contact))
    const relays = contact ? await this.contactRelays(to) : await this.inboxRelaysFor(to)
    try {
      await Promise.any(pool.publish(relays, wrap))
      return true
    } catch {
      return false
    }
  }

  // --- strato post-quantistico (vedi pq.ts) ---

  /** Chiavi ML-KEM degli altri, imparate dai loro messaggi (campo pqk). */
  private kems = new Map<string, string>()
  /** "io>lui": l'altra persona ha già la mia chiave ML-KEM (mi scrive già cifrato). */
  private knowsMine = new Set<string>()
  private kxAt = new Map<string, number>()

  /** La mia chiave che parla con `to` (profilo per i contatti, di sessione per il resto) e la sua coppia ML-KEM. */
  private myKem(contact: boolean) {
    if (contact) {
      const pk = vaultPub()
      const seed = vaultKemSeed()
      return pk && seed ? { pk, keys: kemFor(pk, seed) } : null
    }
    return this.pk ? { pk: this.pk, keys: kemFor(this.pk) } : null
  }

  private peerKem(pk: string): string | undefined {
    return this.kems.get(pk) ?? this.state.convs[pk]?.kem ?? getContact(pk)?.k
  }

  private learnKem(from: string, k: string, contact: boolean) {
    if (this.peerKem(from) === k && this.kems.get(from) === k) return
    this.kems.set(from, k)
    const c = this.state.convs[from]
    if (c && !c.group && c.kem !== k) this.setConv({ ...c, kem: k }) // resta con la chat salvata
    const ct = contact ? getContact(from) : undefined
    if (ct && ct.k !== k) setContact(from, { n: ct.n, k })
  }

  /**
   * Contenuto della busta: con la chiave ML-KEM dell'altra persona, il messaggio cifrato una seconda
   * volta ({t:'pq'}); senza, il formato di prima. Finché l'altra persona non mostra di avere la mia
   * chiave ML-KEM, la allego (pqk).
   */
  private envelope(to: string, p: Payload, contact: boolean): string {
    const me = this.myKem(contact)
    if (!me) return encodePayload(p)
    const adv = this.knowsMine.has(`${me.pk}>${to}`) ? {} : { pqk: pqB64(me.keys.publicKey) }
    const peer = this.peerKem(to)
    if (!peer) return JSON.stringify({ app: APP_TAG, ...p, ...adv })
    const { c, x } = pqSeal(encodePayload(p), me.pk, to, peer)
    return JSON.stringify({ app: APP_TAG, t: 'pq', c, x, ...adv })
  }

  /** Apre il contenuto di una busta (anche lo strato post-quantistico) e impara la chiave ML-KEM allegata. */
  private openContent(content: string, from: string, contact: boolean): Payload | null {
    let o: Record<string, unknown>
    try {
      o = JSON.parse(content)
    } catch {
      return null
    }
    if (!o || typeof o !== 'object' || o.app !== APP_TAG) return null
    if (isB64Len(o.pqk, KEM_PK_BYTES)) this.learnKem(from, o.pqk, contact)
    if (o.t !== 'pq') return decodePayload(content)
    const me = this.myKem(contact)
    if (!me || !isB64Len(o.c, KEM_CT_BYTES) || typeof o.x !== 'string') return null
    const plain = pqOpen(o.c, o.x, from, me.pk, me.keys)
    if (plain == null) {
      // Ha una mia chiave ML-KEM vecchia (es. stessa identità su un altro dispositivo): gli mando quella giusta.
      this.knowsMine.delete(`${me.pk}>${from}`)
      if (Date.now() - (this.kxAt.get(from) ?? 0) > 60_000) {
        this.kxAt.set(from, Date.now())
        void this.send(from, { t: 'kx' })
      }
      return null
    }
    this.knowsMine.add(`${me.pk}>${from}`)
    return decodePayload(plain)
  }

  /** Segnale effimero (non salvato dai relay): stesse chiavi e stessi relay dei messaggi. */
  private async sendEphemeral(to: string, p: Payload): Promise<boolean> {
    if (!this.pool || !this.sk) return false
    const c = this.state.convs[to]
    const contact = !!c?.contact
    const sk = contact ? vaultKey() : this.sk
    if (!sk || c?.secret) return false
    const wrap = ephemeralWrap(this.envelope(to, p, contact), sk, to)
    const relays = contact ? await this.contactRelays(to) : await this.inboxRelaysFor(to)
    try {
      await Promise.any(this.pool.publish(relays, wrap))
      return true
    } catch {
      return false
    }
  }

  /** Un segnale vecchio (relay lento, busta ripetuta) non dice nulla su adesso. */
  private fresh(p: Payload, createdAt: number) {
    return p.t !== 'hb' || Math.abs(Date.now() / 1000 - createdAt) < 180
  }

  // --- online ---

  private hbSentAt = new Map<string, number>()

  /** Chat con una persona a cui mandare il segnale di presenza. */
  private hbTargets(): string[] {
    if (this.state.mode === 'shop' || !showOnline()) return []
    return Object.values(this.state.convs)
      .filter((c) => c.status === 'active' && !c.group && !c.biz && !c.secret)
      .map((c) => c.pubkey)
  }

  private heartbeat(on: boolean, only?: string) {
    if (!this.pk) return
    const now = Date.now()
    for (const pk of only ? [only] : this.hbTargets()) {
      this.hbSentAt.set(pk, now)
      void this.sendEphemeral(pk, { t: 'hb', on })
    }
  }

  private onHeartbeat(from: string, on: boolean) {
    const c = this.state.convs[from]
    if (!c || c.status !== 'active' || c.group || c.biz) return
    if (!on) return this.setOnline(from, 0)
    const was = this.state.online[from] ?? 0
    this.markAlive(from, true)
    // Era assente e torna: rispondo subito, così vede anche lui che ci sono (senza rimbalzi).
    const fresh = Date.now() - was > HEARTBEAT_MS * 2
    if (fresh && document.visibilityState === 'visible' && Date.now() - (this.hbSentAt.get(from) ?? 0) > 20_000 && this.hbTargets().includes(from)) {
      this.heartbeat(true, from)
    }
  }

  private markAlive(pk: string, force = false) {
    const last = this.state.online[pk] ?? 0
    if (!force && last && Date.now() - last < 20_000) return // non si riscrive lo stato a ogni messaggio
    this.setOnline(pk, Date.now())
  }

  private setOnline(pk: string, at: number) {
    if (this.state.online[pk] === at) return
    this.set({ online: { ...this.state.online, [pk]: at } })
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
  /** File o cartella di qualsiasi dimensione: proposta in chat, poi diretti tra i dispositivi. */
  sendFiles(pubkey: string, files: File[]) {
    const c = this.state.convs[pubkey]
    if (!c || c.status !== 'active' || c.group || c.biz || c.secret || this.state.mode === 'shop') return
    const folder = files.some((f) => f.webkitRelativePath)
    // Più file scelti insieme: uno per messaggio (si ricevono anche su telefono).
    if (!folder && files.length > 1) return files.forEach((f) => this.sendFiles(pubkey, [f]))
    // Una cartella solo a chi può salvarla (computer): sul telefono verrebbe rifiutata.
    if (folder && !c.caps?.dir) return
    const x = this.transfers.offer(pubkey, files)
    if (!x) return
    this.pushMsg(pubkey, { id: x.fid, at: Date.now(), from: 'me', kind: 'file', name: x.name, size: x.size, mime: x.mime, ...(x.count ? { count: x.count } : {}) })
  }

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

  /** Messaggio vocale: cifrato e caricato su Blossom come foto e video. Nessun ripiego inline. */
  async sendVoice(pubkey: string, blob: Blob, duration: number) {
    if (this.state.convs[pubkey]?.status !== 'active' || !this.sk) return
    const type = blob.type.split(';')[0]
    if (!isAudioMime(type) || blob.size > MAX_AUDIO_BYTES) return
    const sk = this.sk
    const epoch = this.epoch
    const plain = new Blob([blob], { type })
    const mid = randomHex(8)
    const dur = Math.min(MAX_VOICE_S, Math.round(duration * 10) / 10)
    this.pushMsg(pubkey, {
      id: mid, at: Date.now(), from: 'me', kind: 'media', media: 'audio', state: 'loading', url: this.trackUrl(plain), duration: dur, delivery: 'sending',
    })
    try {
      const up = await uploadEncrypted(plain, sk)
      if (epoch !== this.epoch) return void deleteUploaded(up, sk).catch(() => {})
      const conv = this.state.convs[pubkey]
      this.uploads.set(mid, {
        pubkey, up, expiresAt: Date.now() + BLOB_DELETE_AFTER_MS,
        timer: setTimeout(() => void this.deleteUpload(mid), BLOB_DELETE_AFTER_MS),
        ...(conv?.group ? { waiting: new Set(this.otherMembers(conv)) } : {}),
      })
      this.updateMsg(pubkey, mid, { state: 'ready' })
      const { url: link, sha256, size, key, iv, mime } = up
      this.sendContent(pubkey, { t: 'blob', mid, url: link, sha256, size, key, iv, mime, dur })
    } catch (e) {
      if (epoch !== this.epoch) return
      this.updateMsg(pubkey, mid, { state: 'failed', note: tr().err.voiceNoServer, delivery: 'failed' })
      console.warn((e as Error).message)
    }
  }

  // --- stato conversazioni ---
  private setConv(c: Conv) {
    const was = this.state.convs[c.pubkey]?.status
    // Chiave ML-KEM arrivata prima della chat (es. con la richiesta): resta con la chat salvata.
    const kem = this.kems.get(c.pubkey)
    if (kem && !c.group && c.kem !== kem) c = { ...c, kem }
    this.set({ convs: { ...this.state.convs, [c.pubkey]: c } })
    // Chat appena attiva: dico all'altra persona cosa sa fare il mio dispositivo (es. ricevere cartelle).
    if (c.status === 'active' && was !== 'active' && !c.group && !c.biz && !c.secret && this.state.mode !== 'shop') {
      queueMicrotask(() => {
        void this.send(c.pubkey, { t: 'cap', dir: canReceiveFolder() })
        if (document.visibilityState === 'visible') this.heartbeat(true, c.pubkey)
      })
    }
  }
  private updateConv(pubkey: string, patch: Partial<Conv>) {
    const c = this.state.convs[pubkey]
    if (c) this.setConv({ ...c, ...patch, updatedAt: Date.now() })
  }
  private pushMsg(pubkey: string, m: Msg) {
    const c = this.state.convs[pubkey]
    if (!c) return
    if (c.dis && m.from !== 'system') m = { ...m, xp: m.at + c.dis * 1000 }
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
  /**
   * Richiesta di chat. Di solito a chi è in zona; con `via` anche a chi non lo è (invito
   * personale, "Ci sarò"): profilo e relay arrivano dal link o dall'annuncio, `inv` è il codice
   * dell'invito (chi lo ha creato accetta subito).
   */
  async requestChat(pubkey: string, text: string, via?: { profile: Profile; ib?: string[]; inv?: string }) {
    const peer = this.state.peers[pubkey]
    if (this.state.mode === 'shop') return // l'attività non inizia le chat: risponde
    if ((!peer && !via) || this.state.convs[pubkey] || pubkey === this.pk || this.isBlocked(pubkey)) return
    if (via?.ib) this.noteInbox(pubkey, via.ib)
    const at = Date.now()
    const t = text.trim()
    const profile = peer ? { nick: peer.nick, description: peer.description, tags: peer.tags } : via!.profile
    this.setConv({
      pubkey,
      status: 'outgoing',
      profile,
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
      ...(via?.inv ? { inv: via.inv } : {}),
    })
    if (!ok) this.failNotice(pubkey)
  }

  async accept(pubkey: string) {
    if (this.state.convs[pubkey]?.status !== 'incoming') return
    if (this.state.convs[pubkey].secret) return this.acceptSecret(pubkey)
    this.updateConv(pubkey, { status: 'active' })
    this.pushMsg(pubkey, { id: localId(), at: Date.now(), from: 'system', kind: 'text', text: tr().sys.youAccepted })
    if (!(await this.send(pubkey, { t: 'acc' }))) this.failNotice(pubkey)
  }

  async decline(pubkey: string) {
    if (this.state.convs[pubkey]?.status !== 'incoming') return
    if (this.state.convs[pubkey].secret) return this.endSecret(pubkey, true)
    const convs = { ...this.state.convs }
    delete convs[pubkey]
    this.set({ convs })
    await this.send(pubkey, { t: 'dec' })
  }

  /** `replyTo`: id del messaggio a cui si risponde (citato con un estratto). */
  sendText(pubkey: string, text: string, replyTo?: string) {
    const t = text.trim()
    if (!t || this.state.convs[pubkey]?.status !== 'active') return
    const mid = randomHex(8)
    const q = replyTo ? this.state.convs[pubkey]?.messages.find((x) => x.id === replyTo) : undefined
    const rp: Reply | undefined = q && q.from !== 'system' && /^[0-9a-f]{16}$/.test(q.id)
      ? { m: q.id, t: (q.kind === 'text' ? q.text : '📎').slice(0, MAX_QUOTE) }
      : undefined
    this.pushMsg(pubkey, { id: mid, at: Date.now(), from: 'me', kind: 'text', text: t, delivery: 'sending', ...(rp ? { reply: rp } : {}) })
    // Attività: ogni messaggio porta le risposte rapide, così i pulsanti restano sotto l'ultimo.
    const qr = this.state.mode === 'shop' && !this.state.convs[pubkey]?.group ? shopConfig().quick : []
    this.sendContent(pubkey, { t: 'msg', mid, text: t, ...(qr.length ? { qr } : {}), ...(rp ? { rp } : {}) })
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
    if (c.secret) return this.endSecret(pubkey, true)
    this.endSecretsWith(pubkey, true)
    this.cancelOutbox(pubkey)
    this.calls.endWith(pubkey)
    this.transfers.endWith(pubkey)
    if (this.state.approach[pubkey]) this.stopApproach(pubkey)
    if (c.status === 'active' && !c.contact) void this.send(pubkey, { t: 'bye' })
    const convs = { ...this.state.convs }
    delete convs[pubkey]
    this.set({ convs })
  }

  // --- chat segreta (secret.ts) ---

  private secrets = new Map<string, SecretSession>()
  /** Chat segrete finite: un messaggio in ritardo non le riapre, e non si risponde due volte. */
  private secretEnded = new Set<string>()

  /** Le operazioni sulla catena di chiavi di una chat segreta vanno una alla volta. */
  private secretRun<T>(sx: SecretSession, fn: () => Promise<T>): Promise<T> {
    const r = sx.queue.then(fn, fn)
    sx.queue = r.catch(() => {})
    return r
  }

  /**
   * Propone una chat segreta a chi ho già in una chat attiva. Ritorna la chiave della nuova
   * conversazione (o di quella già aperta con la stessa persona).
   */
  async askSecret(pubkey: string): Promise<string | null> {
    const c = this.state.convs[pubkey]
    if (!c || c.group || c.secret || c.status !== 'active' || !this.pk) return null
    const already = Object.values(this.state.convs).find(
      (x) => x.secret?.peer === pubkey && (x.status === 'active' || x.status === 'outgoing'),
    )
    if (already) return already.pubkey
    const { offer, priv } = await makeOffer()
    if (this.state.convs[pubkey]?.status !== 'active') return null
    const sid = randomHex(32)
    this.secrets.set(sid, { sid, peer: pubkey, mine: true, offer, priv, early: [], queue: Promise.resolve() })
    this.setConv({
      pubkey: sid, status: 'outgoing', profile: c.profile, messages: [], unread: 0, updatedAt: Date.now(),
      secret: { peer: pubkey, mine: true },
    })
    this.pushMsg(pubkey, { id: localId(), at: Date.now(), from: 'system', kind: 'text', text: tr().secret.youAsked })
    if (!(await this.send(pubkey, { t: 'sx-req', sid, ...offer }))) this.failNotice(sid)
    return sid
  }

  private async acceptSecret(sid: string) {
    const sx = this.secrets.get(sid)
    if (!sx || sx.mine || !sx.offer || this.state.convs[sid]?.status !== 'incoming' || !this.pk) return
    let res: { answer: { ec: string; ct: string }; keys: Keys }
    try {
      res = await acceptOffer(sid, sx.peer, this.pk, sx.offer)
    } catch {
      return this.endSecret(sid, true, tr().secret.failed)
    }
    if (this.secrets.get(sid) !== sx) return wipe(res.keys)
    sx.keys = res.keys
    sx.offer = undefined
    this.updateConv(sid, { status: 'active', unread: 0, secret: { peer: sx.peer, mine: false, code: res.keys.code } })
    this.pushMsg(sid, { id: localId(), at: Date.now(), from: 'system', kind: 'text', text: tr().secret.started })
    if (!(await this.send(sx.peer, { t: 'sx-acc', sid, ...res.answer }))) this.failNotice(sid)
  }

  private async onSecret(from: string, p: SecretPayload) {
    if (p.t === 'sx-req') {
      // Solo da chi ho già in una chat attiva.
      const parent = this.state.convs[from]
      if (!parent || parent.group || parent.secret || parent.status !== 'active') return
      if (this.state.convs[p.sid] || this.secrets.has(p.sid) || this.secretEnded.has(p.sid)) return
      const waiting = Object.values(this.state.convs).filter((c) => c.secret?.peer === from && c.status === 'incoming')
      if (waiting.length >= 2) return
      this.secrets.set(p.sid, { sid: p.sid, peer: from, mine: false, offer: { ec: p.ec, kem: p.kem }, early: [], queue: Promise.resolve() })
      this.setConv({
        pubkey: p.sid, status: 'incoming', profile: parent.profile, messages: [], unread: 1, updatedAt: Date.now(),
        secret: { peer: from, mine: false },
      })
      this.pushMsg(from, { id: localId(), at: Date.now(), from: 'system', kind: 'text', text: tr().secret.theyAsked })
      return
    }
    const sx = this.secrets.get(p.sid)
    if (!sx || sx.peer !== from) {
      // Chat segreta che qui non esiste più (per esempio dopo una ricarica): lo si dice, una volta.
      if (!sx && p.t === 'sx' && !this.secretEnded.has(p.sid) && this.state.convs[from]?.status === 'active') {
        this.secretEnded.add(p.sid)
        void this.send(from, { t: 'sx-end', sid: p.sid })
      }
      return
    }
    if (p.t === 'sx-end') return this.endSecret(p.sid, false, tr().secret.endedByPeer)
    if (p.t === 'sx-acc') {
      if (!sx.mine || sx.keys || !sx.offer || !sx.priv || !this.pk) return
      let keys: Keys
      try {
        keys = await finishOffer(p.sid, this.pk, from, sx.offer, sx.priv, { ec: p.ec, ct: p.ct })
      } catch {
        return this.endSecret(p.sid, true, tr().secret.failed)
      }
      if (this.secrets.get(p.sid) !== sx) return wipe(keys)
      sx.keys = keys
      sx.offer = undefined
      sx.priv = undefined
      this.updateConv(p.sid, { status: 'active', secret: { peer: from, mine: true, code: keys.code } })
      this.pushMsg(p.sid, { id: localId(), at: Date.now(), from: 'system', kind: 'text', text: tr().secret.started })
      // Messaggi arrivati prima della risposta (i relay non garantiscono l'ordine).
      const early = sx.early.splice(0)
      for (const m of early) await this.onSecretMsg(sx, m)
      return
    }
    if (!sx.keys) {
      if (sx.mine && sx.early.length < 50) sx.early.push({ n: p.n, iv: p.iv, ct: p.ct })
      return
    }
    await this.onSecretMsg(sx, { n: p.n, iv: p.iv, ct: p.ct })
  }

  private async onSecretMsg(sx: SecretSession, m: Sealed) {
    const keys = sx.keys
    if (!keys) return
    const plain = await this.secretRun(sx, () => openSealed(keys, m))
    if (!plain || this.secrets.get(sx.sid) !== sx) return
    const inner = decodePayload(plain)
    if (!inner || !SECRET_INNER.has(inner.t)) return
    this.onPayload(sx.sid, inner)
  }

  /** Cifra con la chiave del prossimo messaggio e spedisce dentro la normale busta NIP-17. */
  private async sendSecret(sx: SecretSession, p: Payload): Promise<boolean> {
    const keys = sx.keys
    if (!keys || !SECRET_INNER.has(p.t)) return false
    const sealed = await this.secretRun(sx, () => seal(keys, encodePayload(p)))
    if (this.secrets.get(sx.sid) !== sx) return false
    return this.send(sx.peer, { t: 'sx', sid: sx.sid, ...sealed })
  }

  /**
   * Fine di una chat segreta: chiavi cancellate. Chiusa da me (o rifiutata): sparisce con tutti
   * i messaggi e i file. Chiusa dall'altra parte: resta finché non la chiudo, senza poter scrivere.
   */
  private endSecret(sid: string, notify: boolean, note?: string) {
    const sx = this.secrets.get(sid)
    if (sx) {
      if (sx.keys) wipe(sx.keys)
      this.secrets.delete(sid)
      this.secretEnded.add(sid)
      if (notify) void this.send(sx.peer, { t: 'sx-end', sid })
    }
    this.cancelOutbox(sid)
    const c = this.state.convs[sid]
    if (!c) return
    if (note && c.status !== 'incoming') {
      this.updateConv(sid, { status: 'closed' })
      this.pushMsg(sid, { id: localId(), at: Date.now(), from: 'system', kind: 'text', text: note })
      return
    }
    for (const m of c.messages) {
      if (m.kind === 'media' && m.url?.startsWith('blob:')) {
        URL.revokeObjectURL(m.url)
        this.objectUrls = this.objectUrls.filter((u) => u !== m.url)
      }
    }
    const convs = { ...this.state.convs }
    delete convs[sid]
    this.set({ convs })
  }

  /** La chat normale con questa persona finisce: finiscono anche le chat segrete con lei. */
  private endSecretsWith(peer: string, notify: boolean) {
    for (const c of Object.values(this.state.convs)) {
      if (c.secret?.peer === peer) this.endSecret(c.pubkey, notify, notify ? undefined : tr().secret.endedByPeer)
    }
  }

  // --- contatti (biglietto e chat tra chiavi profilo) ---

  /** Si può lasciare il biglietto solo in una chat normale con una persona. */
  private cardable(c: Conv | undefined): c is Conv {
    return !!c && c.status === 'active' && !c.group && !c.secret && !c.biz && !c.contact && this.state.mode !== 'shop'
  }

  /** Lascia il mio biglietto (chiave profilo): chi lo salva potrà scrivermi anche da lontano. */
  async leaveCard(pubkey: string): Promise<boolean> {
    const pk = vaultPub()
    const c = this.state.convs[pubkey]
    if (!pk || !this.cardable(c)) return false
    const seed = vaultKemSeed()
    const k = seed ? pqB64(kemFor(pk, seed).publicKey) : undefined
    if (!(await this.send(pubkey, { t: 'card', pk, n: this.myNick(), ...(k ? { k } : {}) }))) {
      this.failNotice(pubkey)
      return false
    }
    this.updateConv(pubkey, { cardSent: true })
    this.pushMsg(pubkey, { id: localId(), at: Date.now(), from: 'system', kind: 'text', text: tr().contacts.sent })
    return true
  }

  private onCard(from: string, pk: string, n: string, k?: string) {
    const c = this.state.convs[from]
    if (!this.cardable(c) || pk === vaultPub()) return
    if (c.card?.pk === pk && c.card.k === k) return
    this.updateConv(from, { card: { pk, n, ...(k ? { k } : {}) } })
    // Già tra i contatti: si aggiornano solo nome e chiave.
    if (isContact(pk)) return void setContact(pk, { n, k })
    this.pushMsg(from, { id: localId(), at: Date.now(), from: 'system', kind: 'text', text: tr().contacts.got(c.profile.nick) })
  }

  /** Salva tra i contatti il biglietto ricevuto in questa chat. */
  saveCard(pubkey: string) {
    const card = this.state.convs[pubkey]?.card
    if (!card) return
    setContact(card.pk, { n: card.n, k: card.k })
    this.pushMsg(pubkey, { id: localId(), at: Date.now(), from: 'system', kind: 'text', text: tr().contacts.saved(card.n) })
  }

  /** Apre (o riapre) la chat con un contatto salvato. */
  openContact(pk: string): boolean {
    const c = getContact(pk)
    if (!c || !vaultPub() || this.isBlocked(pk)) return false
    const cur = this.state.convs[pk]
    if (cur?.contact) return true
    if (cur) return false
    const at = Date.now()
    this.setConv({ pubkey: pk, status: 'active', contact: true, profile: { nick: c.n, description: '', tags: [] }, messages: [], unread: 0, updatedAt: at })
    return true
  }

  /** Toglie un contatto (e chiude la chat con lui, se aperta). */
  removeContact(pk: string) {
    setContact(pk, null)
    if (this.state.convs[pk]?.contact) void this.closeChat(pk)
  }

  block(pubkey: string): void {
    if (this.state.convs[pubkey]?.group) return
    const sp = this.state.convs[pubkey]?.secret?.peer
    if (sp) return this.block(sp)
    // Ricordato su questo dispositivo anche dopo "Disattiva" (vedi identity.ts).
    rememberBlock(pubkey, this.peersNow()[pubkey] ?? this.state.convs[pubkey]?.profile)
    void this.closeChat(pubkey)
    for (const c of Object.values(this.state.convs)) if (c.group) this.groupCalls.peerGone(c.pubkey, pubkey)
    const peers = { ...this.peersNow() }
    delete peers[pubkey]
    this.peersBuf = null
    const biz = { ...this.state.biz }
    delete biz[pubkey]
    setFollow(pubkey, null)
    setContact(pubkey, null)
    const card = this.state.convs[pubkey]?.card
    if (card) setContact(card.pk, null)
    this.set({ blocked: [...this.state.blocked, pubkey], peers, biz })
  }

  // ---------- Reazioni, "sta scrivendo", proposte d'incontro ----------

  /** Reazione a un messaggio (stessa emoji di nuovo = tolta). Va a tutti, senza conferma. */
  react(key: string, mid: string, e: Reaction) {
    const c = this.state.convs[key]
    const m = c?.messages.find((x) => x.id === mid)
    if (!c || !m || m.from === 'system' || c.status !== 'active' || !this.pk) return
    const next: Reaction | '' = m.reactions?.[this.pk] === e ? '' : e
    this.applyReaction(key, mid, this.pk, next)
    if (c.group) this.toMembers(c, { t: 'g-rx', gid: key, mid, e: next })
    else void this.send(key, { t: 'rx', mid, e: next })
  }

  /** Imposta i messaggi a tempo della chat (nei gruppi solo chi li gestisce). */
  setDisappear(key: string, s: number) {
    const c = this.state.convs[key]
    if (!c || c.status !== 'active' || !isDisappear(s) || (c.dis ?? 0) === s) return
    if (c.group && c.group.admin !== this.pk) return
    this.applyDisappear(key, s, this.pk ?? '')
    if (c.group) this.toMembers(c, { t: 'g-dis', gid: key, s })
    else void this.send(key, { t: 'dis', s })
  }

  private applyDisappear(key: string, s: number, who: string) {
    const c = this.state.convs[key]
    if (!c || (c.dis ?? 0) === s) return
    const nick = who === this.pk ? '' : c.group ? (c.group.members.find((x) => x.pk === who)?.n ?? '') : c.profile.nick
    const text = tr().chat.disChanged(s, nick)
    const next: Conv = { ...c }
    if (s) next.dis = s
    else delete next.dis
    this.setConv(next)
    this.pushMsg(key, { id: localId(), at: Date.now(), from: 'system', kind: 'text', text })
  }

  /** Toglie i messaggi scaduti (messaggi a tempo). */
  private sweepExpired() {
    const now = Date.now()
    let changed: Record<string, Conv> | null = null
    for (const c of Object.values(this.state.convs)) {
      if (!c.messages.some((m) => m.from !== 'system' && m.xp && m.xp <= now)) continue
      for (const m of c.messages) if (m.from !== 'system' && m.xp && m.xp <= now && m.kind === 'media' && m.url?.startsWith('blob:')) URL.revokeObjectURL(m.url)
      changed ??= { ...this.state.convs }
      changed[c.pubkey] = { ...c, messages: c.messages.filter((m) => m.from === 'system' || !m.xp || m.xp > now) }
    }
    if (changed) this.set({ convs: changed })
  }

  /** Posso ancora modificare / cancellare per tutti? Solo miei messaggi, entro 24 ore. */
  canAmend(key: string, mid: string): boolean {
    const m = this.state.convs[key]?.messages.find((x) => x.id === mid)
    return !!m && m.from === 'me' && Date.now() - m.at < EDIT_WINDOW_MS && this.state.convs[key]?.status === 'active'
  }

  /** Cancella un mio messaggio per tutti. */
  deleteMessage(key: string, mid: string) {
    const c = this.state.convs[key]
    if (!c || !this.canAmend(key, mid)) return
    const o = this.outbox.get(mid)
    if (o) {
      clearTimeout(o.timer)
      this.outbox.delete(mid)
    }
    const go = this.gOutbox.get(mid)
    if (go) {
      clearTimeout(go.timer)
      this.gOutbox.delete(mid)
    }
    this.removeMsg(key, mid)
    if (c.group) this.toMembers(c, { t: 'g-del', gid: key, mid })
    else void this.send(key, { t: 'del', mid })
  }

  /** Modifica un mio messaggio di testo. */
  editMessage(key: string, mid: string, text: string) {
    const c = this.state.convs[key]
    const m = c?.messages.find((x) => x.id === mid)
    const t = text.trim().slice(0, MAX_MESSAGE)
    if (!c || !t || !m || m.from !== 'me' || m.kind !== 'text' || !this.canAmend(key, mid) || t === m.text) return
    this.updateMsg(key, mid, { text: t, edited: true })
    if (c.group) this.toMembers(c, { t: 'g-edit', gid: key, mid, text: t })
    else void this.send(key, { t: 'edit', mid, text: t })
  }

  private removeMsg(key: string, mid: string) {
    const c = this.state.convs[key]
    const m = c?.messages.find((x) => x.id === mid)
    if (!c || !m) return
    if (m.from !== 'system' && m.kind === 'media' && m.url?.startsWith('blob:')) URL.revokeObjectURL(m.url)
    this.setConv({ ...c, messages: c.messages.filter((x) => x.id !== mid) })
  }

  /** Cancellazione ricevuta: solo l'autore, entro 24 ore. Se il messaggio arriva dopo, viene ignorato. */
  private applyDelete(key: string, mid: string, who: string) {
    const c = this.state.convs[key]
    if (!c) return
    this.seen.add(c.group ? `${key}:${who}:${mid}` : `${who}:${mid}`)
    const m = c.messages.find((x) => x.id === mid)
    if (!m || m.from !== 'them' || (c.group && m.author !== who)) return
    if (Date.now() - m.at > EDIT_WINDOW_MS) return
    this.removeMsg(key, mid)
  }

  private applyEdit(key: string, mid: string, who: string, text: string) {
    const c = this.state.convs[key]
    const m = c?.messages.find((x) => x.id === mid)
    if (!c || !m || m.from !== 'them' || m.kind !== 'text' || (c.group && m.author !== who)) return
    if (Date.now() - m.at > EDIT_WINDOW_MS) return
    const t = text.trim().slice(0, MAX_MESSAGE)
    if (t) this.updateMsg(key, mid, { text: t, edited: true })
  }

  private applyReaction(key: string, mid: string, who: string, e: string) {
    const m = this.state.convs[key]?.messages.find((x) => x.id === mid)
    if (!m || m.from === 'system') return
    if (e && !(REACTIONS as readonly string[]).includes(e)) return
    const reactions = { ...(m.reactions ?? {}) }
    if (e) reactions[who] = e
    else delete reactions[who]
    this.updateMsg(key, mid, { reactions })
  }

  /**
   * Sto scrivendo: al massimo un avviso ogni 4 s per conversazione. Ogni avviso è una busta
   * cifrata come un messaggio, quindi si manda solo mentre si scrive davvero.
   */
  typing(key: string) {
    const c = this.state.convs[key]
    if (!c || c.status !== 'active') return
    const now = Date.now()
    if (now - (this.typingSentAt.get(key) ?? 0) < TYPING_SEND_EVERY_MS) return
    this.typingSentAt.set(key, now)
    if (c.group) this.toMembers(c, { t: 'g-typ', gid: key, at: now })
    else void this.send(key, { t: 'typ', at: now })
  }

  private noteTyping(key: string, who: string, at: number) {
    // I relay ripetono le buste vecchie quando ci si ricollega: si ignorano gli avvisi non recenti.
    if (Math.abs(Date.now() - at) > 10_000) return
    const until = Date.now() + TYPING_SHOW_MS
    this.set({ typing: { ...this.state.typing, [key]: { ...(this.state.typing[key] ?? {}), [who]: until } } })
    clearTimeout(this.typingTimer)
    this.typingTimer = setTimeout(() => this.pruneTyping(), TYPING_SHOW_MS + 100)
  }

  private clearTyping(key: string, who: string) {
    if (!this.state.typing[key]?.[who]) return
    const t = { ...this.state.typing[key] }
    delete t[who]
    this.set({ typing: { ...this.state.typing, [key]: t } })
  }

  private pruneTyping() {
    const now = Date.now()
    let next = Infinity
    const typing: State['typing'] = {}
    for (const [k, m] of Object.entries(this.state.typing)) {
      const live = Object.fromEntries(Object.entries(m).filter(([, u]) => u > now))
      if (Object.keys(live).length) typing[k] = live
      for (const u of Object.values(live)) next = Math.min(next, u)
    }
    this.set({ typing })
    if (next !== Infinity) this.typingTimer = setTimeout(() => this.pruneTyping(), next - now + 100)
  }

  /** "Ci vediamo qui": luogo, ora e (se scelto) la posizione attuale come punto sulla mappa. */
  async proposeMeet(key: string, place: string, inMinutes: number, withPosition: boolean) {
    const c = this.state.convs[key]
    const name = cleanPlace(place)
    if (!c || c.status !== 'active' || !name || !this.pk) return
    let pos: { lat?: number; lon?: number } = {}
    if (withPosition) {
      try {
        const fix = await preciseFix()
        pos = { lat: fix.lat, lon: fix.lon }
      } catch (e) {
        this.pushMsg(key, { id: localId(), at: Date.now(), from: 'system', kind: 'text', text: tr().sys.locationUnavailable((e as Error).message) })
        return
      }
    }
    const mid = randomHex(8)
    const at = Date.now() + inMinutes * 60_000
    const payload = { t: 'meet' as const, mid, place: name, at, ...pos }
    this.pushMsg(key, { id: mid, at: Date.now(), from: 'me', ...meetFields(payload), answers: { [this.pk]: true }, delivery: 'sending' })
    this.sendContent(key, payload)
  }

  /** Accetto / non posso. Si può cambiare idea finché l'incontro non è passato. */
  answerMeet(key: string, mid: string, ok: boolean) {
    const c = this.state.convs[key]
    const m = c?.messages.find((x) => x.id === mid)
    if (!c || !m || m.kind !== 'meet' || c.status !== 'active' || !this.pk) return
    this.applyMeetAnswer(key, mid, this.pk, ok)
    if (c.group) this.toMembers(c, { t: 'g-meet-r', gid: key, mid, ok })
    else void this.send(key, { t: 'meet-r', mid, ok })
  }

  private applyMeetAnswer(key: string, mid: string, who: string, ok: boolean) {
    const m = this.state.convs[key]?.messages.find((x) => x.id === mid)
    if (!m || m.kind !== 'meet') return
    this.updateMsg(key, mid, { answers: { ...m.answers, [who]: ok } })
  }

  // ---------- Avvicinamento in tempo reale ----------
  //
  // Solo nelle chat a due, solo se lo vogliono entrambi, al massimo 15 minuti. La posizione
  // precisa va cifrata all'altro telefono (come "Invia posizione"); lo schermo mostra solo la
  // distanza arrotondata e se ci si sta avvicinando.

  private setApproach(key: string, a: Approach | null) {
    const approach = { ...this.state.approach }
    if (a) approach[key] = a
    else delete approach[key]
    this.set({ approach })
    this.syncNearWatch()
  }

  /** Chiedo l'avvicinamento, o accetto quello chiesto dall'altra persona. */
  askApproach(key: string) {
    const c = this.state.convs[key]
    if (!c || c.group || c.status !== 'active') return
    const cur = this.state.approach[key]
    if (cur?.phase === 'active' || cur?.phase === 'asking') return
    if (cur?.phase === 'incoming') {
      this.setApproach(key, { phase: 'active', exp: cur.exp })
      this.sys(key, tr().near.started)
      void this.send(key, { t: 'near', on: true, exp: cur.exp })
      return
    }
    const exp = Date.now() + NEAR_TTL_MS
    this.setApproach(key, { phase: 'asking', exp })
    void this.send(key, { t: 'near', on: true, exp })
  }

  stopApproach(key: string) {
    const cur = this.state.approach[key]
    if (!cur) return
    void this.send(key, { t: 'near', on: false, exp: 0 })
    this.dropApproach(key)
    if (cur.phase === 'active') this.sys(key, tr().near.stopped)
  }

  private dropApproach(key: string) {
    this.theirNearFix.delete(key)
    this.nearRef.delete(key)
    if (this.state.approach[key]) this.setApproach(key, null)
  }

  private onNear(from: string, on: boolean, exp: number) {
    const cur = this.state.approach[from]
    if (!on) {
      if (cur?.phase === 'active') this.sys(from, tr().near.stoppedByPeer)
      return this.dropApproach(from)
    }
    // Scadenza: al massimo 15 minuti da adesso, qualunque cosa dichiari l'altro telefono.
    const until = Math.min(exp, Date.now() + NEAR_TTL_MS)
    if (until <= Date.now()) return
    if (cur?.phase === 'asking') {
      this.setApproach(from, { phase: 'active', exp: Math.min(cur.exp, until) })
      this.sys(from, tr().near.started)
    } else if (!cur) {
      this.setApproach(from, { phase: 'incoming', exp: until })
    }
  }

  private onNearUpdate(from: string, p: { lat: number; lon: number; acc: number; at: number }) {
    const cur = this.state.approach[from]
    if (cur?.phase !== 'active' || Math.abs(Date.now() - p.at) > 30_000) return
    this.theirNearFix.set(from, { lat: p.lat, lon: p.lon, acc: p.acc, at: p.at })
    this.updateDistance(from)
  }

  private updateDistance(key: string) {
    const cur = this.state.approach[key]
    const mine = this.myNearFix
    const theirs = this.theirNearFix.get(key)
    if (cur?.phase !== 'active' || !mine || !theirs) return
    const dist = distanceM(mine, theirs)
    const acc = Math.max(5, Math.min(mine.acc, 500) + Math.min(theirs.acc, 500))
    // Verso: solo per spostamenti più grandi dell'incertezza (almeno 15 m).
    const ref = this.nearRef.get(key)
    let trend = cur.trend ?? null
    const step = Math.max(15, acc / 2)
    if (ref === undefined) this.nearRef.set(key, dist)
    else if (Math.abs(dist - ref) >= step) {
      trend = dist < ref ? 'closer' : 'further'
      this.nearRef.set(key, dist)
    }
    this.setApproach(key, { ...cur, dist, acc, trend, updatedAt: Date.now() })
  }

  /** GPS preciso solo mentre almeno un avvicinamento è attivo. */
  private syncNearWatch() {
    const active = Object.entries(this.state.approach).filter(([, a]) => a.phase === 'active')
    if (!active.length) return this.stopNearWatch()
    if (this.nearWatch) return
    if (!('geolocation' in navigator)) return
    const id = navigator.geolocation.watchPosition(
      (p) => {
        this.myNearFix = { lat: p.coords.latitude, lon: p.coords.longitude, acc: p.coords.accuracy, at: Date.now() }
        for (const k of Object.keys(this.state.approach)) this.updateDistance(k)
      },
      () => {},
      { enableHighAccuracy: true, maximumAge: 5_000, timeout: 30_000 },
    )
    this.nearWatch = () => navigator.geolocation.clearWatch(id)
    const tick = () => {
      const now = Date.now()
      for (const [k, a] of Object.entries(this.state.approach)) {
        if (a.exp <= now) {
          if (a.phase === 'active') this.sys(k, tr().near.expired)
          this.dropApproach(k)
          continue
        }
        const f = this.myNearFix
        if (a.phase === 'active' && f && now - f.at < 60_000) void this.send(k, { t: 'near-u', lat: f.lat, lon: f.lon, acc: f.acc, at: now })
      }
    }
    this.nearTimer = setInterval(tick, NEAR_SEND_MS)
    setTimeout(tick, 1_500) // primo invio appena c'è una posizione
  }

  private stopNearWatch() {
    this.nearWatch?.()
    this.nearWatch = null
    clearInterval(this.nearTimer)
    this.nearTimer = undefined
    this.myNearFix = null
  }

  // ---------- Verifica di persona ----------
  //
  // Chi mostra il codice lo genera a caso (4 cifre, valido 5 minuti, 3 tentativi); l'altra persona
  // lo legge sullo schermo e lo scrive. Il codice non passa mai dalla rete prima di essere scritto,
  // quindi indovinarlo a distanza riesce 3 volte su 10.000.

  /** Mostro il mio codice: ne crea uno nuovo. */
  verifyCode(key: string): string | null {
    const c = this.state.convs[key]
    if (!c || c.group || c.status !== 'active') return null
    const n = crypto.getRandomValues(new Uint32Array(1))[0] % 10_000
    const code = String(n).padStart(4, '0')
    this.verCodes.set(key, { code, exp: Date.now() + 5 * 60_000, tries: 0 })
    return code
  }

  /** Scrivo il codice letto sull'altro telefono. */
  submitVerifyCode(key: string, code: string) {
    const c = this.state.convs[key]
    if (!c || c.group || c.status !== 'active' || !/^[0-9]{4}$/.test(code)) return
    void this.send(key, { t: 'ver-c', code })
  }

  private onVerifyCode(from: string, code: string) {
    const v = this.verCodes.get(from)
    if (!v || v.exp < Date.now()) return void this.send(from, { t: 'ver-ok', ok: false })
    v.tries++
    const ok = v.code === code
    if (ok || v.tries >= 3) this.verCodes.delete(from)
    void this.send(from, { t: 'ver-ok', ok })
    if (ok) this.markVerified(from)
  }

  private onVerifyResult(from: string, ok: boolean) {
    if (ok) this.markVerified(from)
    else this.sys(from, tr().verify.wrong)
  }

  private markVerified(key: string) {
    if (this.state.convs[key]?.verified) return
    this.updateConv(key, { verified: true })
    this.sys(key, tr().verify.done)
    // Una stella in più nella tua costellazione (solo su questo dispositivo).
    const c = this.state.convs[key]
    if (c) addStar({ pk: key, nick: c.profile.nick, at: Date.now(), kind: 'met' })
    // Attestato pubblico di incontro: vale anche nelle sessioni future, se l'altra persona ha
    // un'identità con reputazione.
    rememberMet(key)
    void this.publishVouch(key).then(() => setTimeout(() => void this.lookupRep(key, true), 3_000))
    if (this.pool && this.state.cell) this.publishPresence() // conteggio "incontrato di persona" aggiornato
  }

  // ---------- Invito personale, eventi con QR, link d'ingresso ----------
  //
  // Link con tutto il necessario dopo il `#` (il browser non lo manda al server):
  //   #invite=<chiave>.<codice>.<nickname>   chat diretta con chi l'ha creato, anche fuori distanza
  //   #event=<gruppo>.<admin>.<nome>          ingresso nell'evento (gruppo aperto) senza essere in zona

  /** Codice del mio invito: cambia con la chiave (identità temporanea), resta con l'identità stabile. */
  inviteCode(): string | null {
    if (!this.pk) return null
    try {
      const x = JSON.parse(localStorage.getItem('duepassiqui.invite') ?? 'null')
      if (x?.pk === this.pk && /^[0-9a-f]{16}$/.test(x.code)) return x.code
      const code = randomHex(8)
      localStorage.setItem('duepassiqui.invite', JSON.stringify({ pk: this.pk, code }))
      return code
    } catch {
      return null
    }
  }

  private linkBase() {
    return location.origin + location.pathname
  }

  inviteLink(): string | null {
    const code = this.inviteCode()
    if (!this.pk || !code) return null
    return `${this.linkBase()}#invite=${this.pk}.${code}.${encodeURIComponent(this.myNick())}`
  }

  eventLink(gid: string): string | null {
    const c = this.state.convs[gid]
    if (!c?.group?.event) return null
    return `${this.linkBase()}#event=${gid}.${c.group.admin}.${encodeURIComponent(c.profile.nick)}`
  }

  /** Crea un evento: gruppo aperto con QR, fino a 50 persone, che dura `hours` ore. */
  createEvent(name: string, hours: number): string | null {
    const gid = this.createGroup(name, [], '', true)
    if (!gid) return null
    const c = this.state.convs[gid]
    if (c?.group) this.setGroup(gid, { event: Date.now() + Math.min(24, Math.max(1, hours)) * 3600_000 })
    return gid
  }

  /** Link aperto (invito o evento): si usa appena la sessione è pronta. */
  private pendingLink:
    | { kind: 'invite'; pk: string; code: string; nick: string }
    | { kind: 'event'; gid: string; admin: string; name: string }
    | { kind: 'biz'; pk: string; bk: BizKind; name: string }
    | null = null

  openLink(hash: string): boolean {
    const inv = /^#invite=([0-9a-f]{64})\.([0-9a-f]{16})\.?(.*)$/.exec(hash)
    const ev = /^#event=([0-9a-f]{64})\.([0-9a-f]{64})\.?(.*)$/.exec(hash)
    const dec = (x: string) => {
      try {
        return decodeURIComponent(x)
      } catch {
        return ''
      }
    }
    if (inv) this.pendingLink = { kind: 'invite', pk: inv[1], code: inv[2], nick: cleanNick(dec(inv[3])) || '—' }
    else if (ev) this.pendingLink = { kind: 'event', gid: ev[1], admin: ev[2], name: cleanGroupName(dec(ev[3])) || '—' }
    else {
      const b = parseBizLink(hash)
      if (!b) return false
      this.pendingLink = { kind: 'biz', pk: b.pubkey, bk: b.kind, name: b.name }
    }
    this.flushLink()
    return true
  }

  private flushLink() {
    const l = this.pendingLink
    if (!l || !this.pk || !this.state.net.inbox.length) return
    this.pendingLink = null
    if (l.kind === 'biz') {
      // QR dell'attività (tavolo, vetrina…): chat con il bot, che accetta da solo, anche da lontano.
      if (l.pk === this.pk || this.isBlocked(l.pk)) return
      if (!this.state.convs[l.pk]) {
        const b = this.state.biz[l.pk]
        if (b) void this.contactBiz(l.pk)
        else {
          void this.requestChat(l.pk, '', { profile: { nick: l.name, description: '', tags: [] } })
          if (this.state.convs[l.pk]) this.updateConv(l.pk, { biz: { kind: l.bk } })
        }
      }
      if (this.state.convs[l.pk]) this.set({ openRequest: l.pk })
      return
    }
    if (l.kind === 'invite') {
      if (l.pk === this.pk) return
      void this.requestChat(l.pk, '', { profile: { nick: l.nick, description: '', tags: [] }, inv: l.code })
      this.set({ openRequest: l.pk })
    } else {
      if (this.state.convs[l.gid] || l.admin === this.pk) return this.set({ openRequest: l.gid })
      const me = this.meAsMember()
      this.setConv({
        pubkey: l.gid, status: 'outgoing', profile: { nick: l.name, description: '', tags: [] },
        group: { admin: l.admin, v: 0, members: [], invited: [], open: true },
        messages: [{ id: localId(), at: Date.now(), from: 'system', kind: 'text', text: tr().zone.joining }],
        unread: 0, updatedAt: Date.now(),
      })
      void this.send(l.admin, { t: 'g-join', gid: l.gid, n: me.n, ib: me.ib })
      this.set({ openRequest: l.gid })
    }
  }

  /** L'interfaccia ha aperto la chat richiesta dal link. */
  /** Torna alla schermata iniziale dopo un errore d'attivazione (es. scheda dell'attività incompleta). */
  clearError() {
    if (this.state.status === 'error') this.set({ status: 'idle', error: null, errorKind: null })
  }

  clearOpenRequest() {
    if (this.state.openRequest) this.set({ openRequest: null })
  }

  // ---------- Stanza del posto ----------
  //
  // Chat pubblica di chi è qui intorno: cella geohash da 7 caratteri (~150 m) e le 8 accanto.
  // Come le tracce, l'evento porta solo un hash della cella e il testo è cifrato con una chiave
  // ricavata dalla cella: lo legge chi è sul posto. I messaggi durano 3 ore.

  private roomSub: { close: () => void } | null = null
  private roomCellNow: string | null = null
  private roomLastAt = 0

  private onRoomFix(fix: Fix) {
    const cell = roomCell(fix.lat, fix.lon)
    if (cell === this.roomCellNow) return
    this.roomCellNow = cell
    const near = new Set([cell, ...ngeohash.neighbors(cell)].map((c) => placeTag('room', c)))
    this.set({ room: this.state.room.filter((m) => near.has(this.roomTagOf.get(m.id) ?? '')) })
    this.subscribeRoom()
  }

  private roomTagOf = new Map<string, string>()

  private subscribeRoom() {
    if (!this.pool || !this.roomCellNow || !this.state.net.listen.length) return
    this.roomSub?.close()
    const cells = [this.roomCellNow, ...ngeohash.neighbors(this.roomCellNow)]
    const byTag = new Map(cells.map((c) => [placeTag('room', c), c]))
    this.roomSub = this.pool.subscribe(
      uniq([...this.state.net.listen, ...this.state.net.presence]),
      { kinds: [KIND_ROOM], '#x': [...byTag.keys()], since: Math.floor(Date.now() / 1000) - ROOM_TTL_S },
      { onevent: safeEv('room', (ev) => this.onRoom(ev, byTag)) },
    )
  }

  private async onRoom(ev: NostrEvent, byTag: Map<string, string>) {
    const now = Math.floor(Date.now() / 1000)
    if (ev.kind !== KIND_ROOM || getPow(ev.id) < ROOM_POW || this.isBlocked(ev.pubkey) || this.state.room.some((m) => m.id === ev.id)) return
    if (now - ev.created_at > ROOM_TTL_S || ev.created_at - now > 60) return
    const tag = ev.tags.find((t) => t[0] === 'x')?.[1]
    const cell = tag && byTag.get(tag)
    if (!cell) return
    const c = await openSpot(cell, ev.content, 'room')
    if (!c || c.app !== APP_TAG || typeof c.n !== 'string' || typeof c.text !== 'string') return
    const text = c.text.trim().slice(0, MAX_ROOM_MSG)
    const nick = cleanNick(c.n)
    if (!text || !isValidNick(nick) || this.state.room.some((m) => m.id === ev.id)) return
    this.roomTagOf.set(ev.id, tag)
    const msg: RoomMsg = { id: ev.id, pubkey: ev.pubkey, nick, text, at: ev.created_at * 1000, ib: cleanInbox(c.ib) }
    this.set({ room: [...this.state.room, msg].sort((a, b) => a.at - b.at).slice(-200) })
  }

  /** Quanto manca prima di poter scrivere di nuovo nella stanza (ms). */
  roomWait() {
    return Math.max(0, this.roomLastAt + ROOM_EVERY_MS - Date.now())
  }

  async sendRoom(text: string): Promise<boolean> {
    const t = text.trim().slice(0, MAX_ROOM_MSG)
    if (!t || !this.pool || !this.sk || !this.pk || !this.roomCellNow || this.roomWait() > 0) return false
    this.roomLastAt = Date.now()
    const cell = this.roomCellNow
    const now = Math.floor(Date.now() / 1000)
    const content = await sealSpot(cell, { app: APP_TAG, n: this.myNick(), text: t, ib: this.state.net.inbox.filter((u) => INBOX_POOL.includes(u)) }, 'room')
    const mined = await mine(
      { kind: KIND_ROOM, pubkey: this.pk, created_at: now, tags: [['x', placeTag('room', cell)], ['expiration', String(now + ROOM_TTL_S)]], content },
      ROOM_POW,
    )
    const ev = finalizeEvent({ kind: mined.kind, created_at: mined.created_at, tags: mined.tags, content: mined.content }, this.sk)
    this.pool.publish(uniq([...this.state.net.presence, ...this.state.net.listen]), ev).forEach((p) => p.catch(() => {}))
    await this.onRoom(ev, new Map([[placeTag('room', cell), cell]]))
    return true
  }

  private pruneRoom() {
    const min = Date.now() - ROOM_TTL_S * 1000
    const room = this.state.room.filter((m) => m.at > min && !this.isBlocked(m.pubkey))
    if (room.length !== this.state.room.length) this.set({ room })
  }

  // ---------- Modalità viaggio ----------
  //
  // "Sarò a Roma dal 12 al 15": annuncio pubblico nella zona della città di destinazione (celle
  // da 4-6 caratteri del centro), sui relay di quell'area, con scadenza alla fine del soggiorno.
  // Chi vive lì (entro 25 km) lo vede e può scrivere prima dell'arrivo.

  private tripSub: { close: () => void } | null = null

  private subscribeTrips() {
    if (!this.pool || !this.state.cell) return
    this.tripSub?.close()
    const p4 = this.state.cell.slice(0, 4)
    this.tripSub = this.pool.subscribe(
      uniq([...this.state.net.listen, ...this.state.net.presence]),
      { kinds: [KIND_ZONE], '#t': ['dpq-trip'], '#g': [p4, ...ngeohash.neighbors(p4)], since: Math.floor(Date.now() / 1000) - TRIP_AHEAD_DAYS * 86400 },
      { onevent: safeEv('zone', (ev) => this.onZone(ev)) },
    )
  }

  async addTrip(cityId: string, from: number, to: number): Promise<string | null> {
    const city = cityById(cityId)
    if (!city || !this.pool || !this.sk || !this.pk) return null
    const T = tr().trip
    if (to <= from || to - from > MAX_TRIP_DAYS * 86400_000 || to < Date.now() || from > Date.now() + TRIP_AHEAD_DAYS * 86400_000) return T.badDates
    const cell = ngeohash.encode(city.lat, city.lon, 6)
    const now = Math.floor(Date.now() / 1000)
    const mined = await mine(
      {
        kind: KIND_ZONE,
        pubkey: this.pk,
        created_at: now,
        tags: [['g', cell], ['g', cell.slice(0, 5)], ['g', cell.slice(0, 4)], ['t', APP_TAG], ['t', 'dpq-trip'], ['expiration', String(Math.floor(to / 1000))]],
        content: JSON.stringify({
          app: APP_TAG, type: 'trip', city: city.id, from, to, n: this.myNick(), d: this.state.profile.description,
          tags: this.state.profile.tags, ib: this.state.net.inbox.filter((u) => INBOX_POOL.includes(u)),
        }),
      },
      ZONE_POW,
    )
    const ev = finalizeEvent({ kind: mined.kind, created_at: mined.created_at, tags: mined.tags, content: mined.content }, this.sk)
    // Sui relay della zona di destinazione (dove ascolta chi vive lì).
    const relays = uniq([...(await this.keyRelays(cell.slice(0, RELAY_AREA_PRECISION), PRESENCE_POOL)), ...this.state.extraRelays])
    this.pool.publish(relays, ev).forEach((p) => p.catch(() => {}))
    this.onZone(ev, true)
    return null
  }

  deleteTrip(id: string) {
    const x = this.state.trips.find((t) => t.id === id)
    if (!x || x.pubkey !== this.pk || !this.sk || !this.pool) return
    const city = cityById(x.city)
    const ev = finalizeEvent({ kind: 5, created_at: Math.floor(Date.now() / 1000), tags: [['e', id], ['k', String(KIND_ZONE)]], content: '' }, this.sk)
    void (async () => {
      const relays = city ? await this.keyRelays(ngeohash.encode(city.lat, city.lon, RELAY_AREA_PRECISION), PRESENCE_POOL) : []
      this.pool?.publish(uniq([...relays, ...this.state.net.presence]), ev).forEach((p) => p.catch(() => {}))
    })()
    this.set({ trips: this.state.trips.filter((t) => t.id !== id) })
  }

  // ---------- Ci sarò ----------
  //
  // Annuncio pubblico di zona (come la bacheca, tipo 'plan'): attività, ora, luogo facoltativo.
  // Scade due ore dopo l'ora indicata. Chi è in zona vede "alle 21 ci saranno 4 persone qui".

  plansToday(): number {
    try {
      const x = JSON.parse(localStorage.getItem('duepassiqui.plans') ?? '[]') as number[]
      return x.filter((t) => Date.now() - t < 24 * 3600_000).length
    } catch {
      return 0
    }
  }

  async addPlan(k: AvailabilityKind, at: number, place: string): Promise<boolean> {
    if (!this.pool || !this.state.cell || this.plansToday() >= MAX_PLANS_PER_DAY) return false
    if (at < Date.now() - 30 * 60_000 || at > Date.now() + PLAN_AHEAD_MS) return false
    const exp = Math.floor((at + PLAN_LASTS_MS) / 1000)
    const ev = await this.zoneEvent(
      { type: 'plan', k, at, place: cleanPlace(place).slice(0, 60), n: this.myNick(), ib: this.state.net.inbox.filter((u) => INBOX_POOL.includes(u)) },
      exp,
    )
    if (!ev) return false
    try {
      const x = JSON.parse(localStorage.getItem('duepassiqui.plans') ?? '[]') as number[]
      localStorage.setItem('duepassiqui.plans', JSON.stringify([...x.filter((t) => Date.now() - t < 24 * 3600_000), Date.now()]))
    } catch {
      /* ignora */
    }
    this.publishZone(ev)
    this.onZone(ev)
    return true
  }

  deletePlan(id: string) {
    const p = this.state.plans.find((x) => x.id === id)
    if (!p || p.pubkey !== this.pk || !this.sk || !this.pool) return
    const ev = finalizeEvent({ kind: 5, created_at: Math.floor(Date.now() / 1000), tags: [['e', id], ['k', String(KIND_ZONE)]], content: '' }, this.sk)
    this.publishZone(ev)
    this.set({ plans: this.state.plans.filter((x) => x.id !== id) })
  }

  // ---------- Tracce nei luoghi ----------

  /** Nuova posizione: se cambia la cella da ~38 m, si ascoltano le tracce della zona intorno. */
  private onSpotFix(fix: Fix) {
    this.onRoomFix(fix)
    if (this.state.spotAcc !== Math.round(fix.acc)) this.set({ spotAcc: Math.round(fix.acc) })
    const cell = spotCell(fix.lat, fix.lon)
    if (cell === this.spotCellNow) return
    this.spotCellNow = cell
    // Le tracce delle celle lasciate non si leggono più (bisogna esserci).
    const near = new Set(spotCellsAround(cell).map(spotTag))
    this.set({ spots: this.state.spots.filter((x) => near.has(this.spotTagOf.get(x.id) ?? '')) })
    this.subscribeSpots()
  }

  private spotTagOf = new Map<string, string>()
  private spotUploads = new Map<string, Uploaded>()

  private subscribeSpots() {
    if (!this.pool || !this.spotCellNow || !this.state.net.listen.length) return
    this.spotSub?.close()
    const cells = spotCellsAround(this.spotCellNow)
    const byTag = new Map(cells.map((c) => [spotTag(c), c]))
    this.spotSub = this.pool.subscribe(
      uniq([...this.state.net.listen, ...this.state.net.presence]),
      { kinds: [KIND_SPOT], '#x': [...byTag.keys()] },
      { onevent: safeEv('spot', (ev) => this.onSpot(ev, byTag)) },
    )
  }

  private async onSpot(ev: NostrEvent, byTag: Map<string, string>, preview?: Blob) {
    const now = Math.floor(Date.now() / 1000)
    if (ev.kind !== KIND_SPOT || getPow(ev.id) < SPOT_POW || this.isBlocked(ev.pubkey) || this.hiddenSpots.has(ev.id)) return
    if (this.state.spots.some((x) => x.id === ev.id)) return
    const tag = ev.tags.find((t) => t[0] === 'x')?.[1]
    const cell = tag && byTag.get(tag)
    const exp = Number(ev.tags.find((t) => t[0] === 'expiration')?.[1])
    if (!cell || !exp || exp <= now || exp - ev.created_at > (CAPSULE_MAX_DAYS + SPOT_MAX_DAYS) * 86400 + 60) return
    const c = await openSpot(cell, ev.content)
    if (!c || c.app !== APP_TAG || typeof c.n !== 'string') return
    const nick = cleanNick(c.n)
    // Capsula del tempo: contenuto cifrato a tempo, si apre all'ora indicata.
    const cap = typeof c.cap === 'number' && typeof c.tl === 'string' && c.tl.length < 6000 ? { at: c.cap, tl: c.tl } : null
    if (cap && (cap.at / 1000 - ev.created_at > CAPSULE_MAX_DAYS * 86400 + 60 || exp > cap.at / 1000 + SPOT_MAX_DAYS * 86400 + 60)) return
    if (!cap && exp - ev.created_at > SPOT_MAX_DAYS * 86400 + 60) return
    const text = !cap && typeof c.text === 'string' ? c.text.trim().slice(0, MAX_SPOT) : ''
    const ref = cap ? null : spotImage(c.img)
    if ((!text && !ref && !cap) || !isValidNick(nick) || this.state.spots.some((x) => x.id === ev.id)) return
    this.spotTagOf.set(ev.id, tag)
    const spot: Spot = {
      id: ev.id, pubkey: ev.pubkey, nick, text, at: ev.created_at * 1000, exp: exp * 1000,
      ...(ref ? { img: { state: 'loading' as const, gif: ref.mime === GIF_MIME } } : {}),
      ...(cap ? { capsule: { ...cap, open: false } } : {}),
    }
    const spots = [spot, ...this.state.spots].sort((a, b) => b.at - a.at).slice(0, 50)
    // Raccolta: le tracce degli altri trovate qui restano sul dispositivo.
    let found = this.state.found
    if (ev.pubkey !== this.pk && !found.some((f) => f.id === ev.id)) {
      found = [...found, { id: ev.id, text: cap ? tr().capsule.foundLocked : text, nick, at: spot.at, foundAt: Date.now(), ...(ref ? { img: true } : {}) }].slice(-200)
      saveFound(found)
    }
    this.set({ spots, found })
    if (ref) void this.loadSpotImage(ev.id, ref, preview)
    if (cap && Date.now() >= cap.at) void this.openCapsule(ev.id, preview)
  }

  private capTried = new Map<string, number>()

  /** Apre una capsula arrivata alla sua ora (chiede a drand la chiave del giro). */
  private async openCapsule(id: string, preview?: Blob) {
    const x = this.state.spots.find((s) => s.id === id)
    if (!x?.capsule || x.capsule.open || Date.now() < x.capsule.at) return
    if (Date.now() - (this.capTried.get(id) ?? 0) < 30_000) return
    this.capTried.set(id, Date.now())
    const inner = await timeOpen(x.capsule.tl)
    if (!inner) return
    const text = typeof inner.text === 'string' ? inner.text.trim().slice(0, MAX_SPOT) : ''
    const ref = spotImage(inner.img)
    this.set({
      spots: this.state.spots.map((s) =>
        s.id === id
          ? { ...s, text, capsule: { ...s.capsule!, open: true }, ...(ref ? { img: { state: 'loading' as const, gif: ref.mime === GIF_MIME } } : {}) }
          : s,
      ),
    })
    if (ref) void this.loadSpotImage(id, ref, preview)
    const found = this.state.found.map((f) => (f.id === id ? { ...f, text: text || tr().spots.photoOnly, ...(ref ? { img: true } : {}) } : f))
    saveFound(found)
    this.set({ found })
  }

  /** Capsule arrivate all'ora mentre l'app è aperta. */
  private capsuleTick() {
    const now = Date.now()
    for (const x of this.state.spots) if (x.capsule && !x.capsule.open && now >= x.capsule.at) void this.openCapsule(x.id)
  }

  /** Scarica e decifra l'immagine di una traccia (la mia la mostro subito dall'anteprima locale). */
  private async loadSpotImage(id: string, ref: BlobRef, preview?: Blob) {
    const epoch = this.epoch
    const patch = (img: NonNullable<Spot['img']>) =>
      this.set({ spots: this.state.spots.map((x) => (x.id === id ? { ...x, img: { ...x.img, ...img } } : x)) })
    try {
      const blob = preview ?? (await downloadDecrypt(ref))
      if (epoch !== this.epoch) return
      patch({ state: 'ready', url: this.trackUrl(blob) })
    } catch {
      if (epoch === this.epoch) patch({ state: 'failed' })
    }
  }

  /** Quanto manca prima di poter lasciare un'altra traccia (ms). */
  spotWait(): number {
    let last = 0
    try {
      last = Number(localStorage.getItem('duepassiqui.lastSpot') ?? 0)
    } catch {
      /* ignora */
    }
    return Math.max(0, last + SPOT_EVERY_MS - Date.now())
  }

  /** Lascia una traccia qui: posizione precisa una tantum, testo cifrato con la chiave della cella. */
  /** `openAt`: capsula del tempo, si apre a quell'istante (ms). */
  async leaveSpot(text: string, days: number, file?: File | null, openAt?: number): Promise<string | null> {
    const t = text.trim().slice(0, MAX_SPOT)
    if ((!t && !file) || !this.pool || !this.sk || !this.pk) return null
    if (this.spotWait() > 0) return tr().spots.notNow
    const sk = this.sk
    let fix: Fix
    try {
      fix = await preciseFix()
    } catch (e) {
      return tr().sys.locationUnavailable((e as Error).message)
    }
    const cell = spotCell(fix.lat, fix.lon)
    const now = Math.floor(Date.now() / 1000)
    let exp = now + Math.min(SPOT_MAX_DAYS, Math.max(1, days)) * 86400
    // Immagine: ridotta (senza EXIF né GPS), cifrata con una chiave casuale e caricata su Blossom.
    // La chiave viaggia dentro la traccia, cifrata a sua volta con la chiave del luogo.
    let img: BlobRef | undefined
    let preview: Blob | undefined
    let uploaded: Uploaded | undefined
    if (file) {
      try {
        preview = file.type === GIF_MIME ? await prepareGif(file) : await preparePhoto(file)
        const up = await uploadEncrypted(preview, sk)
        uploaded = up
        img = { url: up.url, sha256: up.sha256, size: up.size, key: up.key, iv: up.iv, mime: up.mime }
      } catch (e) {
        return (e as Error).message || tr().err.photoConvert
      }
    }
    let sealed: object = { app: APP_TAG, text: t, n: this.myNick(), ...(img ? { img } : {}) }
    if (openAt) {
      // Capsula: testo e foto cifrati a tempo con drand; visibile per `days` giorni dopo l'apertura.
      if (openAt < Date.now() + 60_000 || openAt > Date.now() + CAPSULE_MAX_DAYS * 86400_000) return tr().capsule.badDate
      try {
        sealed = { app: APP_TAG, n: this.myNick(), cap: openAt, tl: await timeSeal(openAt, { text: t, ...(img ? { img } : {}) }) }
      } catch {
        return tr().capsule.noDrand
      }
      exp = Math.floor(openAt / 1000) + Math.min(SPOT_MAX_DAYS, Math.max(1, days)) * 86400
    }
    const content = await sealSpot(cell, sealed)
    const mined = await mine(
      { kind: KIND_SPOT, pubkey: this.pk, created_at: now, tags: [['x', spotTag(cell)], ['expiration', String(exp)]], content },
      SPOT_POW,
    )
    const ev = finalizeEvent({ kind: mined.kind, created_at: mined.created_at, tags: mined.tags, content: mined.content }, this.sk)
    this.pool.publish(uniq([...this.state.net.presence, ...this.state.net.listen]), ev).forEach((p) => p.catch(() => {}))
    if (uploaded) this.spotUploads.set(ev.id, uploaded)
    try {
      localStorage.setItem('duepassiqui.lastSpot', String(Date.now()))
    } catch {
      /* ignora */
    }
    await this.onSpot(ev, new Map(spotCellsAround(cell).map((c) => [spotTag(c), c])), preview)
    return null
  }

  hideSpot(id: string) {
    this.hiddenSpots.add(id)
    this.set({ spots: this.state.spots.filter((x) => x.id !== id) })
  }

  /** Cancella una mia traccia (NIP-09). */
  deleteSpot(id: string) {
    const x = this.state.spots.find((s) => s.id === id)
    if (!x || x.pubkey !== this.pk || !this.sk || !this.pool) return
    // Immagine caricata in questa sessione: si cancella anche dal server.
    const up = this.spotUploads.get(id)
    if (up) void deleteUploaded(up, this.sk).catch(() => {})
    this.spotUploads.delete(id)
    const ev = finalizeEvent({ kind: 5, created_at: Math.floor(Date.now() / 1000), tags: [['e', id], ['k', String(KIND_SPOT)]], content: '' }, this.sk)
    this.pool.publish(uniq([...this.state.net.presence, ...this.state.net.listen]), ev).forEach((p) => p.catch(() => {}))
    this.hideSpot(id)
  }

  forgetFound() {
    saveFound([])
    this.set({ found: [] })
  }

  // ---------- Faro ----------

  /** Seme comune per i colori del faro (lo calcolano entrambi, nulla passa in rete). */
  beaconSeedFor(key: string): Uint8Array | null {
    const c = this.state.convs[key]
    if (!this.sk || !c || c.group || c.status !== 'active') return null
    return beaconSeed(this.sk, key)
  }

  /** Acceso o spento il faro: lo dico all'altra persona, che può accendere il suo. */
  setBeacon(key: string, on: boolean) {
    const c = this.state.convs[key]
    if (!c || c.group || c.status !== 'active') return
    // Lo spegnimento parte poco dopo: se il faro si riaccende subito (schermata rimontata) si annulla.
    clearTimeout(this.beaconOff.get(key))
    this.beaconOff.delete(key)
    if (on) {
      if (this.beaconOn.has(key)) return
      this.beaconOn.add(key)
      void this.send(key, { t: 'faro', on: true })
      return
    }
    this.beaconOff.set(
      key,
      setTimeout(() => {
        this.beaconOff.delete(key)
        this.beaconOn.delete(key)
        void this.send(key, { t: 'faro', on: false })
      }, 1_500),
    )
  }
  private beaconOn = new Set<string>()
  private beaconOff = new Map<string, ReturnType<typeof setTimeout>>()

  private onBeacon(from: string, on: boolean) {
    const beacons = { ...this.state.beacons }
    if (on) beacons[from] = Date.now() + 15 * 60_000
    else delete beacons[from]
    this.set({ beacons })
    if (on) this.sys(from, tr().beacon.peerOn)
  }

  // ---------- Appuntamento sicuro ----------
  //
  // Chi esce sceglie un contatto fidato (una sua chat). Il contatto riceve la posizione cifrata ogni
  // 5 minuti e l'orario entro cui confermare. La scadenza la controlla il telefono del contatto:
  // l'avviso parte anche se il mio telefono è spento, scarico o rubato. La persona che incontro
  // non riceve nulla.

  /** Il mio appuntamento in corso: la chat con il contatto fidato e lo stato. */
  mySafeDate(): { key: string; safe: SafeDate; link?: string } | null {
    for (const c of Object.values(this.state.convs)) {
      if (c.safe?.role === 'me' && c.safe.status === 'active' && c.status === 'active') return { key: c.pubkey, safe: c.safe }
    }
    const l = this.state.safeLink
    if (l && l.safe.status === 'active') return { key: l.gpk, safe: l.safe, link: l.url }
    return null
  }

  /**
   * Contatto fidato senza app: un link con una chiave segreta dopo il `#` (il browser non la manda
   * al server). Chi lo apre ascolta sui relay le buste NIP-17 indirizzate a quella chiave: inizio,
   * posizione, aiuto, "tutto ok". La chiave resta su questo dispositivo finché l'appuntamento è in corso.
   */
  private safeLinkSk: Uint8Array | null = null

  private saveSafeLink() {
    try {
      const l = this.state.safeLink
      if (!l || !this.safeLinkSk || l.safe.status !== 'active') localStorage.removeItem('duepassiqui.safelink')
      else localStorage.setItem('duepassiqui.safelink', JSON.stringify({ gsk: bytesToHex(this.safeLinkSk), url: l.url, safe: l.safe }))
    } catch {
      /* ignora */
    }
  }

  private loadSafeLink() {
    try {
      const x = JSON.parse(localStorage.getItem('duepassiqui.safelink') ?? 'null')
      if (!x || typeof x.gsk !== 'string' || !/^[0-9a-f]{64}$/.test(x.gsk) || x.safe?.status !== 'active') return
      if (x.safe.until < Date.now() - 6 * 3600_000) return localStorage.removeItem('duepassiqui.safelink')
      this.safeLinkSk = fromHex(x.gsk)
      this.set({ safeLink: { gpk: getPublicKey(this.safeLinkSk), url: String(x.url), safe: x.safe } })
    } catch {
      /* ignora */
    }
  }

  /** Aggiorna il mio appuntamento, che sia con una chat o con un link. */
  private patchMySafe(key: string, safe: SafeDate) {
    const l = this.state.safeLink
    if (l && l.gpk === key) {
      this.set({ safeLink: { ...l, safe } })
      this.saveSafeLink()
    } else {
      this.updateConv(key, { safe })
    }
  }

  /** Link per il contatto fidato (senza app). */
  private makeSafeLink(): { gpk: string; url: string } {
    this.safeLinkSk = generateSecretKey()
    const b64url = btoa(String.fromCharCode(...this.safeLinkSk)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
    const base = location.origin + location.pathname
    return { gpk: getPublicKey(this.safeLinkSk), url: `${base}#guard=${b64url}.${encodeURIComponent(this.myNick())}` }
  }

  /** Chat a due attive che possono fare da contatto fidato (esclusa la persona che incontro). */
  safeGuardians(except?: string) {
    return Object.values(this.state.convs).filter((c) => !c.group && c.status === 'active' && !c.roulette && c.pubkey !== except)
  }

  /** guardian: chiave di una chat, oppure 'link' per un contatto senza app. Ritorna il link, se creato. */
  async startSafe(guardian: string | 'link', withNick: string, minutes: number): Promise<string | null> {
    if (this.mySafeDate() || !this.pool) return null
    const now = Date.now()
    const until = now + Math.min(6 * 60, Math.max(15, minutes)) * 60_000
    const safe: SafeDate = { role: 'me', until, withNick: cleanNick(withNick) || '—', startedAt: now, status: 'active' }
    if (guardian === 'link') {
      const { gpk, url } = this.makeSafeLink()
      this.set({ safeLink: { gpk, url, safe } })
      this.saveSafeLink()
      await this.send(gpk, { t: 'safe', on: true, until, with: safe.withNick })
      void this.sendSafeFix(gpk, false)
      return url
    }
    const c = this.state.convs[guardian]
    if (!c || c.group || c.status !== 'active') return null
    this.updateConv(guardian, { safe })
    this.sys(guardian, tr().safe.startedMe(safe.withNick, hhmm(until)))
    if (!(await this.send(guardian, { t: 'safe', on: true, until, with: safe.withNick }))) this.failNotice(guardian)
    void this.sendSafeFix(guardian, false)
    return null
  }

  // ---------- Rientro sicuro ----------
  // Come l'appuntamento sicuro, ma per tornare a casa: posizione ogni 30 s al contatto, arrivo
  // riconosciuto da solo vicino a casa (la posizione di casa resta sul dispositivo), "Tutto ok?"
  // dopo una sosta lunga e, senza risposta, aiuto automatico. Il contatto viene avvisato anche se
  // non arrivano più posizioni (telefono spento, scarico, rubato).

  /** Casa: salvata solo su questo dispositivo, serve a riconoscere l'arrivo. */
  homePlace(): { lat: number; lon: number } | null {
    try {
      const x = JSON.parse(localStorage.getItem('duepassiqui.home') ?? 'null')
      return x && typeof x.lat === 'number' && typeof x.lon === 'number' ? { lat: x.lat, lon: x.lon } : null
    } catch {
      return null
    }
  }

  async saveHomeHere(): Promise<boolean> {
    try {
      const f = await preciseFix()
      localStorage.setItem('duepassiqui.home', JSON.stringify({ lat: +f.lat.toFixed(5), lon: +f.lon.toFixed(5) }))
      this.set({}) // aggiorna l'interfaccia
      return true
    } catch {
      return false
    }
  }

  forgetHome() {
    try {
      localStorage.removeItem('duepassiqui.home')
    } catch {
      /* ignora */
    }
    this.set({})
  }

  /** Persone conosciute di persona (codice verificato), con chat attiva e vicine adesso. */
  nearbyHelpers(): string[] {
    const now = Date.now()
    return Object.values(this.state.convs)
      .filter((c) => !c.group && c.verified && c.status === 'active')
      .filter((c) => {
        const p = this.state.peers[c.pubkey]
        return p && now - p.at < PEER_TTL_MS
      })
      .map((c) => c.pubkey)
  }

  /** Avvio del rientro. guardian: una chat o 'link'. Ritorna il link, se creato. */
  async startHome(guardian: string | 'link', minutes: number, opts: { auto: boolean; helpers: boolean }): Promise<string | null> {
    if (this.mySafeDate() || !this.pool) return null
    const now = Date.now()
    const until = now + Math.min(3 * 60, Math.max(10, minutes)) * 60_000
    const dest = opts.auto ? this.homePlace() ?? undefined : undefined
    const safe: SafeDate = { role: 'me', mode: 'home', until, withNick: '', startedAt: now, status: 'active', dest, helpers: opts.helpers }
    const msg: Payload = { t: 'safe', on: true, until, with: '—', m: 'home' }
    if (guardian === 'link') {
      const { gpk, url } = this.makeSafeLink()
      this.set({ safeLink: { gpk, url, safe } })
      this.saveSafeLink()
      await this.send(gpk, msg)
      void this.sendSafeFix(gpk, false)
      return url
    }
    const c = this.state.convs[guardian]
    if (!c || c.group || c.status !== 'active') return null
    this.updateConv(guardian, { safe })
    this.sys(guardian, tr().home.startedMe(hhmm(until)))
    if (!(await this.send(guardian, msg))) this.failNotice(guardian)
    void this.sendSafeFix(guardian, false)
    return null
  }

  /** Dopo una sosta: "Sto bene". */
  homeStillOk() {
    const m = this.mySafeDate()
    if (!m || m.safe.mode !== 'home') return
    this.patchMySafe(m.key, { ...m.safe, asked: undefined, moved: m.safe.moved ? { ...m.safe.moved, at: Date.now() } : undefined })
  }

  /** Posizione appena presa durante il rientro: arrivo e soste. */
  private onMyHomeFix(key: string, fix: SafeFix) {
    const m = this.mySafeDate()
    if (!m || m.key !== key || m.safe.mode !== 'home') return
    const s = m.safe
    if (s.dest && distanceM(fix, s.dest) < Math.max(80, Math.min(fix.acc, 150))) return this.safeOk(true)
    if (fix.acc > 150) return // posizione troppo imprecisa per giudicare una sosta
    if (!s.moved || distanceM(fix, s.moved) > 40) return this.patchMySafe(key, { ...s, moved: { lat: fix.lat, lon: fix.lon, at: fix.at } })
    if (!s.asked && fix.at - s.moved.at > HOME_STILL_MS) this.patchMySafe(key, { ...s, asked: Date.now() })
  }

  /** Arrivo al contatto anche a chi aiuta qui vicino: fine dell'allarme. */
  private async sendHelp(sos: SafeFix | null) {
    const p = sos ?? { lat: 0, lon: 0, acc: -1, at: Date.now() }
    for (const pk of this.nearbyHelpers()) void this.send(pk, { t: 'help', ...p })
  }

  private onHelp(from: string, p: Extract<Payload, { t: 'help' }>) {
    const c = this.state.convs[from]
    if (!c) return
    if (p.acc < 0 && p.lat === 0 && p.lon === 0 && c.safe?.nearbyHelp) {
      // Fine: la persona sta bene (o è arrivata).
      this.updateConv(from, { safe: { ...c.safe, status: 'ok' } })
      return this.sys(from, tr().home.helpOver)
    }
    const fix: SafeFix | undefined = p.acc >= 0 ? { lat: p.lat, lon: p.lon, acc: p.acc, at: p.at } : undefined
    this.updateConv(from, {
      safe: { role: 'guard', mode: 'home', nearbyHelp: true, until: Date.now() + 3600_000, withNick: '', startedAt: Date.now(), status: 'sos', last: fix },
    })
    this.sys(from, tr().home.helpGuard)
  }

  /** "Tutto ok" (o arrivo riconosciuto): finisce e lo dice al contatto. */
  safeOk(arrived = false) {
    const m = this.mySafeDate()
    if (!m) return
    const home = m.safe.mode === 'home'
    const helped = home && m.safe.helpers && this.helpSent
    this.patchMySafe(m.key, { ...m.safe, status: 'ok', asked: undefined })
    this.sys(m.key, home ? (arrived ? tr().home.arrivedMe : tr().home.okMe) : tr().safe.okMe)
    void this.send(m.key, { t: 'safe', on: false, until: m.safe.until, with: m.safe.withNick || '—', ok: true, ...(home ? { m: 'home' as const } : {}), ...(arrived ? { arr: true } : {}) })
    if (helped) void this.sendHelp(null)
    this.helpSent = false
  }

  private helpSent = false

  /** Mi serve più tempo. */
  safeExtend(minutes: number) {
    const m = this.mySafeDate()
    if (!m) return
    const until = Math.max(m.safe.until, Date.now()) + minutes * 60_000
    this.patchMySafe(m.key, { ...m.safe, until, reminded: false })
    void this.send(m.key, { t: 'safe', on: true, until, with: m.safe.withNick })
  }

  /** Aiuto: allarme immediato al contatto con la posizione precisa. */
  async safeSos() {
    const m = this.mySafeDate()
    if (!m) return
    if (m.safe.asked) this.patchMySafe(m.key, { ...m.safe, asked: undefined })
    this.sys(m.key, tr().safe.sosSentMe)
    const fix = await this.sendSafeFix(m.key, true)
    if (m.safe.mode === 'home' && m.safe.helpers) {
      this.helpSent = true
      void this.sendHelp(fix)
    }
  }

  private safeFixAt = 0

  private async sendSafeFix(key: string, sos: boolean): Promise<SafeFix | null> {
    this.safeFixAt = Date.now()
    let fix: Fix
    try {
      fix = await preciseFix()
    } catch {
      // Senza posizione l'allarme parte comunque, con l'ultima nota.
      if (sos) void this.send(key, { t: 'safe-sos', lat: 0, lon: 0, acc: -1, at: Date.now() })
      return null
    }
    const p = { lat: fix.lat, lon: fix.lon, acc: Math.round(fix.acc), at: Date.now() }
    void this.send(key, sos ? { t: 'safe-sos', ...p } : { t: 'safe-u', ...p })
    if (!sos) this.onMyHomeFix(key, p)
    return p
  }

  /** Il contatto fidato ha visto l'allarme: torna a stato normale (resta in chat il messaggio). */
  safeDismiss(key: string) {
    const c = this.state.convs[key]
    if (c?.safe?.role !== 'guard') return
    this.updateConv(key, { safe: { ...c.safe, status: c.safe.status === 'sos' || c.safe.status === 'late' ? 'ok' : c.safe.status } })
  }

  private onSafe(from: string, p: Extract<Payload, { t: 'safe' | 'safe-u' | 'safe-sos' }>) {
    const c = this.state.convs[from]
    if (!c) return
    const S = tr().safe
    const H = tr().home
    if (p.t === 'safe') {
      const home = p.m === 'home'
      if (p.on) {
        const prev = c.safe?.role === 'guard' && c.safe.status !== 'ok' && !c.safe.nearbyHelp ? c.safe : null
        const until = Math.min(p.until, Date.now() + 7 * 3600_000)
        this.updateConv(from, {
          safe: { role: 'guard', ...(home ? { mode: 'home' as const } : {}), until, withNick: p.with, startedAt: prev?.startedAt ?? Date.now(), status: 'active', last: prev?.last },
        })
        this.sys(from, prev ? S.extendedGuard(hhmm(until)) : home ? H.startedGuard(hhmm(until)) : S.startedGuard(p.with, hhmm(until)))
      } else if (c.safe?.role === 'guard') {
        this.updateConv(from, { safe: { ...c.safe, status: 'ok' } })
        this.sys(from, home ? (p.arr ? H.arrivedGuard : H.okGuard) : S.okGuard)
      }
      return
    }
    if (c.safe?.role !== 'guard') return
    const fix: SafeFix | undefined = p.acc >= 0 ? { lat: p.lat, lon: p.lon, acc: p.acc, at: p.at } : c.safe.last
    if (p.t === 'safe-u') {
      // Segnale tornato dopo un avviso "nessun segnale": si torna in attesa normale.
      if (c.safe.status === 'late' && c.safe.why === 'signal') {
        this.updateConv(from, { safe: { ...c.safe, status: 'active', why: undefined, last: fix } })
        return this.sys(from, H.signalBack)
      }
      return this.updateConv(from, { safe: { ...c.safe, last: fix } })
    }
    this.updateConv(from, { safe: { ...c.safe, status: 'sos', last: fix } })
    this.sys(from, S.sosGuard)
  }

  /** Il mio appuntamento o rientro: promemoria, posizione periodica, "Tutto ok?" senza risposta. */
  private mySafeTick(key: string, s: SafeDate, now: number) {
    if (!s.reminded && now > s.until - 10 * 60_000) this.patchMySafe(key, { ...s, reminded: true })
    if (s.mode === 'home' && s.asked && now - s.asked > HOME_ASK_MS) {
      void this.safeSos() // nessuna risposta dopo la sosta: aiuto automatico
      return
    }
    if (now - this.safeFixAt > (s.mode === 'home' ? HOME_FIX_MS : 5 * 60_000)) void this.sendSafeFix(key, false)
  }

  private safeTick() {
    const now = Date.now()
    const l = this.state.safeLink
    if (l && l.safe.status === 'active') this.mySafeTick(l.gpk, l.safe, now)
    for (const c of Object.values(this.state.convs)) {
      const s = c.safe
      if (!s || s.status !== 'active') continue
      if (s.role === 'guard' && now > s.until) {
        // Nessun "tutto ok" entro l'orario: avviso.
        this.updateConv(c.pubkey, { safe: { ...s, status: 'late', why: 'time' } })
        this.sys(c.pubkey, s.mode === 'home' ? tr().home.lateGuard(c.profile.nick) : tr().safe.lateGuard(c.profile.nick))
      } else if (s.role === 'guard' && s.mode === 'home' && !s.nearbyHelp && now - (s.last?.at ?? s.startedAt) > HOME_SIGNAL_ALARM_MS) {
        // Rientro: da troppo tempo non arrivano posizioni (telefono spento, scarico, senza rete).
        this.updateConv(c.pubkey, { safe: { ...s, status: 'late', why: 'signal' } })
        this.sys(c.pubkey, tr().home.signalGuard(c.profile.nick))
      } else if (s.role === 'me') {
        this.mySafeTick(c.pubkey, s, now)
      }
    }
  }

  // ---------- Roulette ----------

  /** "Sorprendimi": cerco qualcuno per qualche minuto (null = smetto). */
  setRoulette(on: boolean) {
    this.rlSent = null
    this.set({ roulette: on ? { until: Date.now() + ROULETTE_SEEK_MS } : null })
    if (this.pool && this.state.cell) this.publishPresence()
    if (on) this.rouletteTick()
  }

  /** Chi cerca anche lui, tra le persone che vedo (e che passano i miei filtri). */
  rouletteSeekers(): string[] {
    const now = Date.now()
    const min = trust().minVouches
    return Object.values(this.state.peers)
      .filter((p) => p.rl && now - p.at < PEER_TTL_MS && !this.state.convs[p.pubkey] && !this.rlMet.has(p.pubkey))
      .filter((p) => (this.rlSkip.get(p.pubkey) ?? 0) < now)
      .filter((p) => !min || (this.state.reputation[p.pubkey]?.count ?? 0) >= min)
      .map((p) => p.pubkey)
  }

  private rlPayload(slot: number): Payload {
    return {
      t: 'rl', slot, n: this.myNick(), d: this.state.profile.description, tags: this.state.profile.tags,
      ib: this.state.net.inbox.filter((u) => INBOX_POOL.includes(u)),
    }
  }

  private rouletteTick() {
    this.safeTick()
    this.capsuleTick()
    const now = Date.now()
    // Chat della roulette: scadenza, decisione, chiusura.
    for (const c of Object.values(this.state.convs)) {
      const r = c.roulette
      if (!r || c.status !== 'active') continue
      if (r.mine === false || r.theirs === false || now > r.until + ROULETTE_DECIDE_MS) {
        void this.closeChat(c.pubkey)
      }
    }
    const rl = this.state.roulette
    if (!rl) return
    if (rl.until < now) return this.setRoulette(false)
    if (!this.pk) return
    const slot = rouletteSlot(now)
    if (this.rlSent && this.rlSent.slot === slot) return
    if (this.rlSent) this.rlSkip.set(this.rlSent.pk, now + 60_000) // non ha risposto nel giro precedente
    const partner = roulettePartner(this.pk, this.rouletteSeekers(), slot)
    this.rlSent = partner ? { pk: partner, slot } : null
    if (partner) {
      this.rlSentTo.set(partner, slot)
      void this.send(partner, this.rlPayload(slot))
    }
  }

  private onRoulette(from: string, p: Extract<Payload, { t: 'rl' }>) {
    const rl = this.state.roulette
    if (!rl || rl.until < Date.now() || !this.pk || this.state.convs[from] || this.rlMet.has(from)) return
    const slot = rouletteSlot()
    if (Math.abs(p.slot - slot) > 1) return
    // Risposta al mio invito: basta questa (l'altra persona può aver già tolto "cerco" dalla presenza).
    const reply = (this.rlSentTo.get(from) ?? -9) >= slot - 1
    // Altrimenti: solo chi vedo in zona mentre cerca, e che scelgo anch'io con lo stesso calcolo.
    if (!reply && (!this.state.peers[from]?.rl || roulettePartner(this.pk, this.rouletteSeekers(), p.slot) !== from)) return
    if (!reply) void this.send(from, this.rlPayload(p.slot))
    this.noteInbox(from, p.ib)
    this.rlMet.add(from)
    this.rlSent = null
    this.rlSentTo.clear()
    const at = Date.now()
    this.setConv({
      pubkey: from,
      status: 'active',
      profile: { nick: p.n, description: p.d, tags: p.tags },
      roulette: { until: at + ROULETTE_CHAT_MS },
      messages: [{ id: localId(), at, from: 'system', kind: 'text', text: tr().roulette.matched }],
      unread: 1,
      updatedAt: at,
    })
    this.set({ roulette: null })
    if (this.state.cell) this.publishPresence()
  }

  /** Dopo i 5 minuti: continuo (true) o chiudo (false). */
  rouletteKeep(key: string, keep: boolean) {
    const c = this.state.convs[key]
    if (!c?.roulette || c.status !== 'active') return
    void this.send(key, { t: 'rl-k', keep })
    if (!keep) return void this.closeChat(key)
    this.applyKeep(key, { ...c.roulette, mine: true })
  }

  private onRouletteKeep(from: string, keep: boolean) {
    const c = this.state.convs[from]
    if (!c?.roulette) return
    if (!keep) {
      this.updateConv(from, { status: 'closed', roulette: undefined })
      this.sys(from, tr().roulette.ended)
      return
    }
    this.applyKeep(from, { ...c.roulette, theirs: true })
  }

  private applyKeep(key: string, r: NonNullable<Conv['roulette']>) {
    if (r.mine && r.theirs) {
      this.updateConv(key, { roulette: undefined })
      this.sys(key, tr().roulette.kept)
    } else {
      this.updateConv(key, { roulette: r })
    }
  }

  // ---------- Fiducia: biglietto d'ingresso, attestati, blocchi ricordati ----------

  isBlockedKey(pk: string) {
    return this.isBlocked(pk)
  }

  private isBlocked(pk: string) {
    return this.state.blocked.includes(pk) || blockedForever(pk)
  }

  /** La chiave in uso è quella dell'identità con reputazione. */
  isLongIdentity() {
    const id = longIdentity()
    return !!(id && this.sk && trust().long && id.sk === bytesToHex(this.sk))
  }

  /** Biglietto d'ingresso: salvato con l'identità con reputazione, altrimenti calcolato ora. */
  private prepareTicket(epoch: number) {
    const pk = this.pk
    if (!pk) return
    if (this.state.mode === 'shop') {
      const t = shopTicket(pk)
      if (t) {
        this.ticket = t
        this.set({ shopReady: true })
        return
      }
    }
    const saved = (this.isLongIdentity() ? longIdentity()?.ticket : undefined) ?? this.resumeTicket
    if (saved && validTicket(pk, saved)) {
      this.ticket = saved
      return
    }
    this.ticket = undefined
    mineTicket(pk)
      .then((t) => {
        if (epoch !== this.epoch || this.pk !== pk) return
        this.ticket = t
        if (this.state.mode === 'shop') {
          saveShopTicket(t)
          this.set({ shopReady: true })
        } else if (this.isLongIdentity()) saveTicket(t)
        if (this.state.cell) this.publishPresence() // annuncio di nuovo, ora con il biglietto
      })
      .catch(() => {
        /* Worker non disponibile: si resta senza biglietto */
      })
  }

  private repRelays(pk: string) {
    return this.keyRelays(`rep:${pk}`, uniq([...PRESENCE_POOL, ...INBOX_POOL]))
  }

  /** Attestato pubblico "ci siamo incontrati di persona" (NIP-32), con proof-of-work. */
  private async publishVouch(target: string) {
    if (!this.pool || !this.sk || !this.pk) return
    const now = Math.floor(Date.now() / 1000)
    const mined = await mine(
      {
        kind: KIND_VOUCH,
        pubkey: this.pk,
        created_at: now,
        tags: [['L', VOUCH_NS], ['l', 'met', VOUCH_NS], ['p', target], ['t', APP_TAG]],
        content: '',
      },
      VOUCH_POW,
    )
    const ev = finalizeEvent({ kind: mined.kind, created_at: mined.created_at, tags: mined.tags, content: mined.content }, this.sk)
    const relays = uniq([...(await this.repRelays(target)), ...this.state.extraRelays])
    await Promise.allSettled(this.pool.publish(relays, ev))
  }

  /**
   * Reputazione di una persona: chi attesta di averla incontrata di persona. Ogni autore conta una
   * volta; servono proof-of-work e firma valida (verificata dal pool). Attestati falsi da chiavi
   * create apposta restano possibili: per questo conta di più "known", gli attestati di persone
   * che ho incontrato anch'io.
   */
  lookupRep(pk: string, force = false): Promise<Reputation | null> {
    const cached = this.state.reputation[pk]
    if (!force && cached && Date.now() - cached.at < REP_CACHE_MS) return Promise.resolve(cached)
    const running = this.repLoading.get(pk)
    if (running) return running
    if (!this.pool) return Promise.resolve(null)
    // In coda: le richieste di più persone partono insieme (fino a 50 chiavi per richiesta).
    const job = new Promise<Reputation | null>((resolve) => this.repQueue.set(pk, resolve))
    this.repLoading.set(pk, job)
    if (!this.repTimer) this.repTimer = setTimeout(() => void this.flushRep(), 400)
    return job
  }

  private repQueue = new Map<string, (r: Reputation | null) => void>()
  private repTimer: ReturnType<typeof setTimeout> | undefined

  private async flushRep() {
    this.repTimer = undefined
    const batch = new Map(this.repQueue)
    this.repQueue.clear()
    const pool = this.pool
    const epoch = this.epoch
    const done = (pk: string, r: Reputation | null) => {
      this.repLoading.delete(pk)
      batch.get(pk)?.(r)
    }
    if (!pool || !batch.size) return batch.forEach((_, pk) => done(pk, null))
    // Gli attestati stanno sui relay scelti dalla chiave di ciascuno, tutti nel gruppo comune:
    // chiedendo a tutto il gruppo basta una richiesta per molte persone.
    const relays = uniq([...[...PRESENCE_POOL, ...INBOX_POOL].filter((u) => this.healthy.has(u)), ...this.state.extraRelays])
    const pks = [...batch.keys()]
    const authorsOf = new Map(pks.map((pk) => [pk, new Set<string>()]))
    try {
      for (let i = 0; i < pks.length; i += 50) {
        const chunk = pks.slice(i, i + 50)
        const evs = await pool.querySync(relays, { kinds: [KIND_VOUCH], '#p': chunk, '#L': [VOUCH_NS] }, { maxWait: 4_000 })
        for (const ev of evs) {
          if (getPow(ev.id) < VOUCH_POW || !ev.tags.some((t) => t[0] === 'l' && t[1] === 'met' && t[2] === VOUCH_NS)) continue
          for (const t of ev.tags) {
            if (t[0] === 'p' && t[1] !== ev.pubkey) authorsOf.get(t[1])?.add(ev.pubkey)
          }
        }
      }
    } catch {
      /* relay non raggiungibili: si riprova alla prossima richiesta */
    }
    if (epoch !== this.epoch) return batch.forEach((_, pk) => done(pk, null))
    const mine = new Set([
      ...(longIdentity()?.met ?? []),
      ...Object.values(this.state.convs).filter((c) => c.verified).map((c) => c.pubkey),
      ...(this.pk ? [this.pk] : []),
    ])
    const now = Date.now()
    const reputation = { ...this.state.reputation }
    for (const [pk, authors] of authorsOf) {
      reputation[pk] = { count: authors.size, known: [...authors].filter((a) => mine.has(a)).length, at: now }
    }
    this.set({ reputation })
    for (const pk of pks) done(pk, reputation[pk])
  }

  /** Persone incontrate di persona in questa sessione (dichiarato nell'annuncio). */
  verifiedCount() {
    return Object.values(this.state.convs).filter((c) => c.verified && !c.group).length
  }

  // ---------- Bacheca di zona e gruppi aperti ----------
  //
  // Eventi pubblici firmati con la chiave temporanea, con proof-of-work, scadenza e i tag `g` della
  // zona: stanno sui relay di presenza e li legge solo chi è entro la distanza reciproca.

  private async zoneEvent(content: object, expSec: number, extraTags: string[][] = []) {
    if (!this.pk || !this.sk || !this.state.cell) return null
    const cell = this.state.cell
    const now = Math.floor(Date.now() / 1000)
    const mined = await mine(
      {
        kind: KIND_ZONE,
        pubkey: this.pk,
        created_at: now,
        tags: [
          ['g', cell],
          ['g', cell.slice(0, 5)],
          ['g', cell.slice(0, 4)],
          ['t', APP_TAG],
          ['expiration', String(expSec)],
          ...extraTags,
        ],
        content: JSON.stringify({ app: APP_TAG, ...content, r: this.state.radius }),
      },
      ZONE_POW,
    )
    return finalizeEvent({ kind: mined.kind, created_at: mined.created_at, tags: mined.tags, content: mined.content }, this.sk)
  }

  private publishZone(ev: NostrEvent) {
    if (!this.pool) return
    this.pool.publish(uniq([...this.state.net.presence, ...this.state.net.listen]), ev).forEach((p) => p.catch(() => {}))
  }

  /** Quanto manca prima di poter scrivere di nuovo in bacheca (ms; 0 = si può). */
  postWait(): number {
    let last = 0
    try {
      last = Number(localStorage.getItem('duepassiqui.lastPost') ?? 0)
    } catch {
      /* ignora */
    }
    return Math.max(0, last + POST_EVERY_MS - Date.now())
  }

  async post(text: string, hours: number): Promise<boolean> {
    const t = text.trim().slice(0, MAX_POST)
    if (!t || !this.pool || !this.state.cell || this.postWait() > 0) return false
    const exp = Math.floor(Date.now() / 1000) + Math.min(6, Math.max(1, hours)) * 3600
    const ev = await this.zoneEvent({ type: 'post', text: t, n: this.myNick() }, exp)
    if (!ev) return false
    try {
      localStorage.setItem('duepassiqui.lastPost', String(Date.now()))
    } catch {
      /* ignora */
    }
    this.publishZone(ev)
    this.onZone(ev)
    return true
  }

  /** Cancella un mio messaggio in bacheca (NIP-09). */
  deletePost(id: string) {
    const p = this.state.board.find((x) => x.id === id)
    if (!p || p.pubkey !== this.pk || !this.sk || !this.pool) return
    const ev = finalizeEvent(
      { kind: 5, created_at: Math.floor(Date.now() / 1000), tags: [['e', id], ['k', String(KIND_ZONE)]], content: '' },
      this.sk,
    )
    this.publishZone(ev)
    this.set({ board: this.state.board.filter((x) => x.id !== id) })
  }

  hidePost(id: string) {
    this.hiddenPosts.add(id)
    this.set({ board: this.state.board.filter((x) => x.id !== id) })
  }

  /** Annuncio dei gruppi aperti che gestisco (al primo giro e poi ogni 4 minuti). */
  private announceOpenGroups() {
    if (!this.pk || !this.state.cell) return
    const now = Date.now()
    for (const c of Object.values(this.state.convs)) {
      const g = c.group
      if (!g?.open || c.status !== 'active' || g.admin !== this.pk) continue
      if (now - (this.ogAnnouncedAt.get(c.pubkey) ?? 0) < OPEN_GROUP_REFRESH_MS) continue
      this.ogAnnouncedAt.set(c.pubkey, now)
      const gid = c.pubkey
      void this.zoneEvent(
        {
          type: 'og', gid, name: c.profile.nick, count: g.members.length,
          ib: this.state.net.inbox.filter((u) => INBOX_POOL.includes(u)),
        },
        Math.floor(now / 1000) + OPEN_GROUP_TTL_S,
      ).then((ev) => {
        // Nel frattempo il gruppo è stato chiuso (o riannunciato): questo annuncio non serve più.
        if (!ev || this.ogAnnouncedAt.get(gid) !== now) return
        this.ogEventIds.set(gid, [...(this.ogEventIds.get(gid) ?? []), ev.id].slice(-20))
        this.publishZone(ev)
        this.onZone(ev)
      })
    }
  }

  /** Tolgo dalla zona un mio gruppo aperto: annuncio "chiuso" (più recente) e cancellazione NIP-09 degli annunci. */
  private unannounceOpenGroup(gid: string) {
    this.ogAnnouncedAt.delete(gid)
    const ids = this.ogEventIds.get(gid) ?? []
    this.ogEventIds.delete(gid)
    void this.zoneEvent({ type: 'og', gid, closed: true }, Math.floor(Date.now() / 1000) + OPEN_GROUP_TTL_S).then((closed) => {
      if (!closed) return
      this.publishZone(closed)
      this.onZone(closed)
    })
    if (ids.length && this.sk) {
      const del = finalizeEvent(
        { kind: 5, created_at: Math.floor(Date.now() / 1000), tags: [...ids.map((id) => ['e', id]), ['k', String(KIND_ZONE)]], content: '' },
        this.sk,
      )
      this.publishZone(del)
    }
    const zoneGroups = { ...this.state.zoneGroups }
    delete zoneGroups[gid]
    this.set({ zoneGroups })
  }

  /** Chiedo di entrare in un gruppo aperto della zona. */
  async joinOpenGroup(gid: string) {
    const z = this.state.zoneGroups[gid]
    if (!z || !this.pk || this.state.convs[gid]) return
    this.noteInbox(z.admin, z.inbox)
    const me = this.meAsMember()
    this.setConv({
      pubkey: gid,
      status: 'outgoing',
      profile: { nick: z.name, description: '', tags: [] },
      group: { admin: z.admin, v: 0, members: [], invited: [], open: true },
      messages: [{ id: localId(), at: Date.now(), from: 'system', kind: 'text', text: tr().zone.joining }],
      unread: 0,
      updatedAt: Date.now(),
    })
    if (!(await this.send(z.admin, { t: 'g-join', gid, n: me.n, ib: me.ib }))) this.failNotice(gid)
  }

  private subscribeZone() {
    if (!this.pool || !this.state.cell) return
    this.zoneSub?.close()
    this.zoneDelSub?.close()
    const since = Math.floor((Date.now() - PLAN_AHEAD_MS - PLAN_LASTS_MS) / 1000) // fino a 26 ore ("Ci sarò" per domani)
    const areas = areaOf(this.state.cell, this.state.radius, listenPrecision(this.state.radius))
    this.zoneSub = this.pool.subscribe(
      this.state.net.listen,
      { kinds: [KIND_ZONE], '#t': [APP_TAG], '#g': areas, since },
      { onevent: safeEv('zone', (ev) => this.onZone(ev)) },
    )
    this.zoneDelSub = this.pool.subscribe(
      this.state.net.listen,
      { kinds: [5], '#k': [String(KIND_ZONE)], since },
      { onevent: safeEv('zone-del', (ev) => this.onZoneDelete(ev)) },
    )
  }

  private onZone(ev: NostrEvent, mine = false) {
    const now = Math.floor(Date.now() / 1000)
    if (ev.kind !== KIND_ZONE || getPow(ev.id) < ZONE_POW || this.state.blocked.includes(ev.pubkey)) return
    // "Ci sarò" può riguardare domani: vive fino a 26 ore; bacheca e gruppi al massimo 6.
    const long = ev.content.includes('"type":"plan"')
    const trip = ev.content.includes('"type":"trip"')
    const maxS = trip ? (TRIP_AHEAD_DAYS + MAX_TRIP_DAYS) * 86400 + 60 : long ? (PLAN_AHEAD_MS + PLAN_LASTS_MS) / 1000 + 60 : 6 * 3600 + 60
    if (this.hiddenPosts.has(ev.id) || now - ev.created_at > maxS || ev.created_at - now > 60) return
    if (!ev.tags.some((t) => t[0] === 't' && t[1] === APP_TAG)) return
    const exp = Number(ev.tags.find((t) => t[0] === 'expiration')?.[1])
    if (!exp || exp <= now || exp - ev.created_at > maxS) return
    const cell = ev.tags.find((t) => t[0] === 'g' && t[1]?.length === GEOHASH_PRECISION)?.[1]
    if (!cell || !this.state.cell) return
    let c: Record<string, unknown>
    try {
      c = JSON.parse(ev.content)
    } catch {
      return
    }
    if (c?.app !== APP_TAG) return
    // Viaggio: lo vede chi vive entro 25 km dalla città, qualunque distanza abbia scelto.
    if (c.type === 'trip') {
      if (!mine && cellDistanceKm(this.state.cell, cell) > TRIP_SEE_KM) return
      const city = typeof c.city === 'string' ? cityById(c.city) : undefined
      const from = Number(c.from), to = Number(c.to)
      const nick = typeof c.n === 'string' ? cleanNick(c.n) : ''
      if (!city || !isValidNick(nick) || !(to > from) || to - from > MAX_TRIP_DAYS * 86400_000 || this.state.trips.some((t) => t.id === ev.id)) return
      const prof = cleanProfile({ nick, description: typeof c.d === 'string' ? c.d : '', tags: strList(c.tags) })
      const x: Trip = { id: ev.id, pubkey: ev.pubkey, nick, desc: prof.description, tags: prof.tags, city: city.id, from, to, ib: cleanInbox(c.ib) }
      this.set({ trips: [...this.state.trips, x].filter((t) => t.to > Date.now()).sort((a, b) => a.from - b.from).slice(0, 200) })
      return
    }
    // Distanza reciproca, come per la presenza.
    const radius = isRadius(c.r) ? c.r : DEFAULT_RADIUS_KM
    if (cellDistanceKm(this.state.cell, cell) > Math.min(this.state.radius, radius)) return
    if (c.type === 'post' && typeof c.text === 'string' && typeof c.n === 'string') {
      const text = c.text.trim().slice(0, MAX_POST)
      const nick = cleanNick(c.n)
      if (!text || !isValidNick(nick) || this.state.board.some((p) => p.id === ev.id)) return
      const board = [...this.state.board, { id: ev.id, pubkey: ev.pubkey, nick, text, at: ev.created_at * 1000, exp: exp * 1000 }]
        .filter((p) => p.exp > Date.now())
        .sort((a, b) => b.at - a.at)
        .slice(0, 100)
      this.set({ board })
    } else if (c.type === 'plan' && typeof c.n === 'string' && isAvKind(c.k) && typeof c.at === 'number') {
      const nick = cleanNick(c.n)
      const at = c.at
      if (!isValidNick(nick) || at > Date.now() + PLAN_AHEAD_MS + 60_000 || this.state.plans.some((p) => p.id === ev.id)) return
      const plan: Plan = {
        id: ev.id, pubkey: ev.pubkey, nick, k: c.k, at, place: typeof c.place === 'string' ? cleanPlace(c.place).slice(0, 60) : '',
        exp: exp * 1000, ib: cleanInbox(c.ib),
      }
      this.set({ plans: [...this.state.plans, plan].filter((p) => p.exp > Date.now()).sort((a, b) => a.at - b.at).slice(0, 200) })
    } else if (c.type === 'og' && typeof c.gid === 'string' && /^[0-9a-f]{64}$/.test(c.gid) && c.closed === true) {
      // Gruppo eliminato da chi lo gestisce: sparisce dalla zona e non torna con annunci più vecchi.
      const prev = this.state.zoneGroups[c.gid]
      this.closedOg.set(c.gid, ev.created_at * 1000)
      if (prev && prev.admin === ev.pubkey) {
        const zoneGroups = { ...this.state.zoneGroups }
        delete zoneGroups[c.gid]
        this.set({ zoneGroups })
      }
    } else if (c.type === 'og' && typeof c.gid === 'string' && /^[0-9a-f]{64}$/.test(c.gid) && typeof c.name === 'string') {
      if ((this.closedOg.get(c.gid) ?? 0) >= ev.created_at * 1000) return
      const name = cleanGroupName(c.name)
      const count = typeof c.count === 'number' ? Math.max(1, Math.min(MAX_GROUP_MEMBERS, Math.floor(c.count))) : 1
      const prev = this.state.zoneGroups[c.gid]
      if (!name || (prev && prev.at >= ev.created_at * 1000)) return
      const z: ZoneGroup = { id: ev.id, gid: c.gid, name, admin: ev.pubkey, count, at: ev.created_at * 1000, exp: exp * 1000, inbox: cleanInbox(c.ib) }
      this.set({ zoneGroups: { ...this.state.zoneGroups, [c.gid]: z } })
    }
  }

  private onZoneDelete(ev: NostrEvent) {
    const ids = ev.tags.filter((t) => t[0] === 'e').map((t) => t[1])
    const board = this.state.board.filter((p) => !(ids.includes(p.id) && p.pubkey === ev.pubkey))
    if (board.length !== this.state.board.length) this.set({ board })
    const plans = this.state.plans.filter((p) => !(ids.includes(p.id) && p.pubkey === ev.pubkey))
    if (plans.length !== this.state.plans.length) this.set({ plans })
    const trips = this.state.trips.filter((t) => !(ids.includes(t.id) && t.pubkey === ev.pubkey))
    if (trips.length !== this.state.trips.length) this.set({ trips })
    const gone = Object.values(this.state.zoneGroups).filter((z) => ids.includes(z.id) && z.admin === ev.pubkey)
    if (gone.length) {
      const zoneGroups = { ...this.state.zoneGroups }
      gone.forEach((z) => delete zoneGroups[z.gid])
      this.set({ zoneGroups })
    }
  }

  /** Toglie dalla bacheca e dai gruppi in zona ciò che è scaduto. */
  private pruneZone() {
    const now = Date.now()
    const board = this.state.board.filter((p) => p.exp > now && !this.state.blocked.includes(p.pubkey))
    const plans = this.state.plans.filter((p) => p.exp > now && !this.isBlocked(p.pubkey))
    if (plans.length !== this.state.plans.length) this.set({ plans })
    const trips = this.state.trips.filter((t) => t.to > now && !this.isBlocked(t.pubkey))
    if (trips.length !== this.state.trips.length) this.set({ trips })
    this.pruneRoom()
    const zoneGroups = Object.fromEntries(Object.entries(this.state.zoneGroups).filter(([, z]) => z.exp > now))
    if (board.length !== this.state.board.length || Object.keys(zoneGroups).length !== Object.keys(this.state.zoneGroups).length) {
      this.set({ board, zoneGroups })
    }
  }

  // ---------- Disponibile per ----------

  /** Cosa mi va di fare adesso, per quante ore (null = niente). Si annuncia subito. */
  setAvailable(k: AvailabilityKind | null, hours = 1) {
    const available = k ? { k, until: Date.now() + Math.min(4, Math.max(1, hours)) * 3600_000 } : null
    this.set({ available })
    savePrefs(this.prefs())
    if (this.pool && this.state.cell) this.publishPresence()
  }

  // ---------- Segnalazioni tra persone vicine ----------
  //
  // Nessun moderatore: chi blocca qualcuno può anche segnalarlo a chi è in zona, con un evento
  // pubblico NIP-56 (kind 1984) firmato dalla propria chiave temporanea, con proof-of-work e
  // scadenza di 24 ore. Ognuno conta da solo quante persone diverse hanno segnalato una chiave e
  // mostra un avviso; nessuno viene nascosto. Limite: le chiavi sono gratuite, quindi chi vuole
  // può crearne più d'una per segnalare (il proof-of-work lo rende solo più lento).

  async report(pubkey: string, reason: ReportReason) {
    if (!this.pool || !this.sk || !this.pk || !this.state.cell || pubkey === this.pk) return
    if (this.state.reported.includes(pubkey)) return
    this.set({ reported: [...this.state.reported, pubkey] })
    const now = Math.floor(Date.now() / 1000)
    const cell = this.state.cell
    const sk = this.sk
    const relays = uniq([...this.state.net.presence, ...this.state.net.listen])
    const pool = this.pool
    const mined = await mine(
      {
        kind: KIND_REPORT,
        pubkey: this.pk,
        created_at: now,
        tags: [
          ['p', pubkey, reason],
          ['g', cell.slice(0, 4)],
          ['g', cell.slice(0, 5)],
          ['t', APP_TAG],
          ['expiration', String(now + REPORT_TTL_S)],
        ],
        content: '',
      },
      REPORT_POW,
    )
    const ev = finalizeEvent({ kind: mined.kind, created_at: mined.created_at, tags: mined.tags, content: mined.content }, sk)
    pool.publish(relays, ev).forEach((p) => p.catch(() => {}))
    this.onReport(ev)
  }

  private subscribeReports() {
    if (!this.pool || !this.state.cell) return
    this.reportSub?.close()
    const areas = uniq(areaOf(this.state.cell, this.state.radius, listenPrecision(this.state.radius)).map((a) => a.slice(0, 4)))
    this.reportSub = this.pool.subscribe(
      this.state.net.listen,
      { kinds: [KIND_REPORT], '#t': [APP_TAG], '#g': areas, since: Math.floor(Date.now() / 1000) - REPORT_TTL_S },
      { onevent: safeEv('report', (ev) => this.onReport(ev)) },
    )
  }

  private onReport(ev: NostrEvent) {
    const now = Math.floor(Date.now() / 1000)
    if (ev.kind !== KIND_REPORT || getPow(ev.id) < REPORT_POW) return
    if (now - ev.created_at > REPORT_TTL_S || ev.created_at - now > 60) return
    if (!ev.tags.some((t) => t[0] === 't' && t[1] === APP_TAG)) return
    const exp = Number(ev.tags.find((t) => t[0] === 'expiration')?.[1])
    if (exp && exp < now) return
    const target = ev.tags.find((t) => t[0] === 'p')?.[1]
    if (!target || !/^[0-9a-f]{64}$/.test(target) || target === ev.pubkey) return
    const by = this.reportsBy.get(target) ?? new Set<string>()
    if (by.has(ev.pubkey)) return
    by.add(ev.pubkey)
    this.reportsBy.set(target, by)
    this.set({ reports: { ...this.state.reports, [target]: by.size } })
  }

  /** Quante persone diverse in zona hanno segnalato questa chiave (0 sotto la soglia). */
  reportCount(pubkey: string): number {
    const n = this.state.reports[pubkey] ?? 0
    return n >= REPORT_THRESHOLD ? n : 0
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
    const { v, admin, members, event } = c.group
    const p: Payload = { t: 'g-mem', gid, name: c.profile.nick, v, admin, members, ...(event ? { ev: event } : {}) }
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
  createGroup(name: string, invitees: string[], text = '', open = false): string | null {
    const n = cleanGroupName(name)
    if (!n || !this.pk) return null
    const gid = randomHex(32)
    this.setConv({
      pubkey: gid,
      status: 'active',
      profile: { nick: n, description: '', tags: [] },
      group: { admin: this.pk, v: 1, members: [this.meAsMember()], invited: [], ...(open ? { open: true } : {}) },
      messages: [{ id: localId(), at: Date.now(), from: 'system', kind: 'text', text: open ? tr().zone.created : tr().groups.created }],
      unread: 0,
      updatedAt: Date.now(),
    })
    for (const pk of invitees.slice(0, MAX_GROUP_MEMBERS - 1)) void this.inviteToGroup(gid, pk, text)
    if (open) this.announceOpenGroups()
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
    this.disco.endGroup(gid)
    if (c.status === 'active') this.toMembers(c, { t: 'g-leave', gid })
    if (c.status === 'incoming') void this.send(c.group.admin, { t: 'g-dec', gid })
    const convs = { ...this.state.convs }
    delete convs[gid]
    this.set({ convs })
  }

  /** Chi gestisce il gruppo (o l'evento) lo elimina: lo dice a tutti, lo toglie dalla zona e dalla lista. */
  deleteGroup(gid: string) {
    const c = this.state.convs[gid]
    const g = c?.group
    if (!c || !g || g.admin !== this.pk) return
    this.cancelOutbox(gid)
    this.groupCalls.endGroup(gid)
    this.disco.endGroup(gid)
    const to = [...new Set([...this.otherMembers(c), ...g.invited.map((m) => m.pk)])]
    this.toMembers(c, { t: 'g-end', gid }, to)
    if (g.open) this.unannounceOpenGroup(gid)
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
        // Gruppo aperto: entra chi lo chiede, finché c'è posto. Altrimenti solo chi è stato invitato.
        if ((!g.open && !g.invited.some((m) => m.pk === from)) || g.members.length >= (g.event ? MAX_EVENT_MEMBERS : MAX_GROUP_MEMBERS)) return
        this.noteInbox(from, p.ib)
        this.setGroup(p.gid, {
          members: [...g.members, { pk: from, n: p.n, ib: p.ib }],
          invited: g.invited.filter((m) => m.pk !== from),
          v: g.v + 1,
        })
        this.sys(p.gid, T.joined(p.n))
        this.publishMembers(p.gid)
        if (g.open) this.ogAnnouncedAt.delete(p.gid) // nuovo conteggio nell'annuncio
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
          this.disco.endGroup(p.gid)
          this.updateConv(p.gid, { status: 'closed', group: { ...g, v: p.v, members: p.members, admin: p.admin } })
          this.sys(p.gid, T.youWereRemoved)
          return
        }
        if (c.status === 'outgoing' && inside) {
          // Richiesta di entrare in un gruppo aperto accolta.
          this.updateConv(p.gid, { status: 'active', profile: { ...c.profile, nick: p.name }, group: { ...g, v: p.v, admin: p.admin, members: p.members, ...(p.ev ? { event: p.ev } : {}) } })
          this.sys(p.gid, T.youJoined)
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
        this.updateConv(p.gid, { profile: { ...c.profile, nick: p.name }, group: { ...g, v: p.v, admin: p.admin, members: p.members, ...(p.ev ? { event: p.ev } : {}) } })
        return
      }
      case 'g-end': {
        if (!g || from !== g.admin || from === this.pk) return
        this.cancelOutbox(p.gid)
        this.groupCalls.endGroup(p.gid)
        this.disco.endGroup(p.gid)
        if (c.status !== 'active') {
          const convs = { ...this.state.convs }
          delete convs[p.gid]
          this.set({ convs })
          return
        }
        this.updateConv(p.gid, { status: 'closed' })
        this.sys(p.gid, g.event ? T.eventDeleted : T.groupDeleted)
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
      case 'gc-cam':
        if (!g || c.status !== 'active' || !isMember || from === this.pk) return
        this.groupCalls.onPayload(p.gid, from, p)
        return
      case 'gd-on':
      case 'gd-off':
      case 'gd-join':
      case 'gd-leave':
      case 'gd-offer':
      case 'gd-ans':
        if (!g || c.status !== 'active' || !isMember || from === this.pk) return
        this.disco.onPayload(p.gid, from, p)
        return
      case 'g-lw':
        // Solo spettacoli che partono a breve (non vecchi messaggi ripetuti dai relay).
        if (!g || c.status !== 'active' || !isMember || from === this.pk) return
        if (p.at < Date.now() - p.dur * 1000 || p.at > Date.now() + 60_000) return
        this.showLight(p.gid, p.at, p.dur, p.mode, p.pal, p.seed)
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
        this.clearTyping(p.gid, from)
        if (x.t === 'msg') this.pushMsg(p.gid, { ...base, kind: 'text', text: x.text, ...(x.rp ? { reply: x.rp } : {}) })
        if (x.t === 'meet') this.pushMsg(p.gid, { ...base, ...meetFields(x), answers: { [from]: true } })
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
      case 'g-rx':
        if (g && c.status === 'active' && isMember) this.applyReaction(p.gid, p.mid, from, p.e)
        return
      case 'g-dis':
        if (g && c.status === 'active' && isMember && from === g.admin) this.applyDisappear(p.gid, p.s, from)
        return
      case 'g-del':
        if (g && c.status === 'active' && isMember) this.applyDelete(p.gid, p.mid, from)
        return
      case 'g-edit':
        if (g && c.status === 'active' && isMember) this.applyEdit(p.gid, p.mid, from, p.text)
        return
      case 'g-typ':
        if (g && c.status === 'active' && isMember) this.noteTyping(p.gid, from, p.at)
        return
      case 'g-meet-r':
        if (g && c.status === 'active' && isMember) this.applyMeetAnswer(p.gid, p.mid, from, p.ok)
        return
    }
  }
}

export const session = new Session()

// Solo in sviluppo: accesso dalla console per i test manuali.
if (import.meta.env.DEV) (window as unknown as { duepassiqui: Session }).duepassiqui = session

/** Immagine allegata a una traccia: stesse regole dei file in chat (server noti, dimensioni, formato). */
function spotImage(x: unknown): BlobRef | null {
  const i = x as Record<string, unknown> | null
  if (!i || typeof i !== 'object') return null
  const { url, sha256, size, key, iv, mime } = i
  if (typeof url !== 'string' || !isAllowedBlobUrl(url)) return null
  if (typeof sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(sha256)) return null
  if (mime !== IMAGE_MIME && mime !== GIF_MIME) return null
  if (typeof size !== 'number' || size <= 0 || size > maxBytesFor(mime as typeof IMAGE_MIME)) return null
  if (typeof key !== 'string' || !/^[A-Za-z0-9+/]{43}=$/.test(key)) return null
  if (typeof iv !== 'string' || !/^[A-Za-z0-9+/]{16}$/.test(iv)) return null
  return { url, sha256, size, key, iv, mime: mime as typeof IMAGE_MIME }
}

const hhmm = (t: number) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
