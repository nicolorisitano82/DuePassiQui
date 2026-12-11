import { isB64Len, KEM_PK_BYTES } from './pqConst'
import { getPow } from 'nostr-tools/nip13'
import { validTicket } from './ticket'
import { validAnswer, validOffer } from './secret'
import { cleanCatalog, cleanQuick, type Catalog } from './biz'
import type { NostrEvent } from 'nostr-tools/pure'
import {
  APP_TAG,
  KIND_PRESENCE,
  MAX_DESCRIPTION,
  MAX_IMAGE_BYTES,
  MAX_MESSAGE,
  MAX_NICK,
  MAX_PHOTO_B64,
  MAX_TAGS,
  MAX_VIDEO_BYTES,
  MAX_AUDIO_BYTES,
  MIN_NICK,
  POW_DIFFICULTY,
  PRESENCE_MAX_AGE_S,
  INBOX_POOL,
  DEFAULT_RADIUS_KM,
  GEOHASH_PRECISION,
  MAX_EVENT_MEMBERS,
  MAX_GROUP_NAME,
  RADIUS_OPTIONS,
  VIEW_TIMERS,
} from './config'

// ---------- Presenza (pubblica, nella cella geohash) ----------

export type Profile = { nick: string; description: string; tags: string[] }

/** inbox: relay su cui la persona riceve i messaggi (solo relay della lista ufficiale). */
export type Presence = Profile & {
  pubkey: string; cell: string; at: number; radius: number; inbox: string[]; av?: Availability; vc?: number
  /** Biglietto d'ingresso valido (prova di lavoro sulla chiave, vedi ticket.ts). */
  ticket?: boolean
  /** Identità con reputazione: la stessa chiave nelle sessioni successive. */
  rep?: boolean
  /** Ha premuto "Sorprendimi": cerca qualcuno per la roulette. */
  rl?: boolean
  /** Appena tornato (app riaperta): chi è in zona si riannuncia subito, così la lista si riempie. */
  wake?: boolean
}

/**
 * "Disponibile per": cosa ti va di fare adesso e fino a quando (ms). Scade da solo: dopo `until`
 * non si annuncia più e chi lo riceve lo ignora.
 */
export const AVAILABILITY = ['coffee', 'drink', 'food', 'walk', 'sport', 'chat'] as const
export type AvailabilityKind = (typeof AVAILABILITY)[number]
export type Availability = { k: AvailabilityKind; until: number }
export const isAvKind = (x: unknown): x is AvailabilityKind => (AVAILABILITY as readonly unknown[]).includes(x)
/** Durata massima accettata: 4 ore (più un margine per gli orologi sfasati). */
const AV_MAX_MS = 4 * 3600_000 + 10 * 60_000

/** Tiene solo relay della lista ufficiale: un elenco arbitrario farebbe collegare a server scelti da altri. */
export const cleanInbox = (x: unknown): string[] =>
  Array.isArray(x) ? [...new Set(x.filter((u): u is string => typeof u === 'string' && INBOX_POOL.includes(u)))].slice(0, 8) : []

export type Radius = (typeof RADIUS_OPTIONS)[number]
export const isRadius = (x: unknown): x is Radius => (RADIUS_OPTIONS as readonly unknown[]).includes(x)

/** `r`: distanza scelta (km). Serve a chi riceve per applicare la visibilità reciproca. */
export function presenceContent(p: Profile, radius: Radius, inbox: string[], av?: Availability | null, vc = 0, tk?: string, rep = false, rl = false, wake = false): string {
  const a = av && av.until > Date.now() ? { av: { k: av.k, u: Math.floor(av.until / 1000) } } : {}
  // vc: persone che mi hanno incontrato di persona in questa sessione (dichiarato da me, non verificabile).
  const v = vc > 0 ? { vc: Math.min(vc, 99) } : {}
  const id = { ...(tk ? { tk } : {}), ...(rep ? { rep: 1 } : {}), ...(rl ? { rl: 1 } : {}), ...(wake ? { w: 1 } : {}) }
  return JSON.stringify({ app: APP_TAG, n: p.nick, d: p.description, t: p.tags, r: radius, ib: inbox, ...a, ...v, ...id })
}

function parseAv(x: unknown, nowSec: number): Availability | undefined {
  const a = x as { k?: unknown; u?: unknown } | null
  if (!a || !isAvKind(a.k) || typeof a.u !== 'number' || !Number.isFinite(a.u)) return undefined
  if (a.u <= nowSec || a.u * 1000 - nowSec * 1000 > AV_MAX_MS) return undefined
  return { k: a.k, until: a.u * 1000 }
}

/** Nickname: niente caratteri di controllo o invisibili, spazi compressi. */
export function cleanNick(n: string): string {
  return n
    .normalize('NFC')
    .replace(/[\p{C}\u200B-\u200F\u2028-\u202F\u2060-\u206F]/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_NICK)
}

export const isValidNick = (n: string) => cleanNick(n).length >= MIN_NICK

export function cleanProfile(p: Profile): Profile {
  return {
    nick: cleanNick(p.nick),
    description: p.description.trim().slice(0, MAX_DESCRIPTION),
    tags: p.tags
      .map((t) => t.trim().toLowerCase().slice(0, 24))
      .filter(Boolean)
      .slice(0, MAX_TAGS),
  }
}

/** Annuncio di uscita: chi si disattiva lo pubblica per sparire subito dalle liste altrui. */
export function leaveContent(): string {
  return JSON.stringify({ app: APP_TAG, gone: true })
}

export type Leave = { gone: true; pubkey: string; at: number }

const strList = (x: unknown) => (Array.isArray(x) ? x.filter((v): v is string => typeof v === 'string') : [])

/** Valida un annuncio ricevuto. Null se non valido / spam / vecchio. */
export function parsePresence(ev: NostrEvent, nowSec: number): Presence | Leave | null {
  if (ev.kind !== KIND_PRESENCE) return null
  if (getPow(ev.id) < POW_DIFFICULTY) return null
  if (nowSec - ev.created_at > PRESENCE_MAX_AGE_S || ev.created_at - nowSec > 30) return null
  if (!ev.tags.some((t) => t[0] === 't' && t[1] === APP_TAG)) return null
  // Più tag `g` (cella da ~1 km e da ~5 km, per chi cerca lontano): la zona è quella più precisa.
  const cell = ev.tags.find((t) => t[0] === 'g' && t[1]?.length === GEOHASH_PRECISION)?.[1]
  if (!cell || !/^[0-9b-hjkmnp-z]+$/.test(cell)) return null
  try {
    const c = JSON.parse(ev.content)
    if (c?.app === APP_TAG && c.gone === true) return { gone: true, pubkey: ev.pubkey, at: ev.created_at * 1000 }
    if (c?.app !== APP_TAG || typeof c.d !== 'string' || typeof c.n !== 'string') return null
    const prof = cleanProfile({ nick: c.n, description: c.d, tags: strList(c.t) })
    if (!prof.description || !isValidNick(prof.nick)) return null
    const radius = isRadius(c.r) ? c.r : DEFAULT_RADIUS_KM
    const inbox = cleanInbox(c.ib)
    const av = parseAv(c.av, nowSec)
    const vc = typeof c.vc === 'number' && Number.isInteger(c.vc) && c.vc > 0 && c.vc < 100 ? { vc: c.vc } : {}
    const ticket = validTicket(ev.pubkey, c.tk) ? { ticket: true } : {}
    const rep = c.rep === 1 ? { rep: true } : {}
    const rlFlag = c.rl === 1 ? { rl: true } : {}
    const wake = c.w === 1 ? { wake: true } : {}
    return { ...prof, pubkey: ev.pubkey, cell, at: ev.created_at * 1000, radius, inbox, ...(av ? { av } : {}), ...vc, ...ticket, ...rep, ...rlFlag, ...wake }
  } catch {
    return null
  }
}

// ---------- Messaggi privati (dentro gift wrap NIP-17) ----------

/** Formati multimediali accettati. */
export const IMAGE_MIME = 'image/jpeg'
/** GIF animate (cataloghi pubblici o file locali): inviate così come sono, senza ricompressione. */
export const GIF_MIME = 'image/gif'
export const VIDEO_MIMES = ['video/mp4', 'video/quicktime', 'video/webm'] as const
/** Messaggi vocali: Opus in WebM (Chrome, Firefox, Android) o AAC in MP4 (Safari). */
export const AUDIO_MIMES = ['audio/webm', 'audio/mp4', 'audio/ogg'] as const
export const isAudioMime = (m: string): m is (typeof AUDIO_MIMES)[number] => (AUDIO_MIMES as readonly string[]).includes(m)
/** Durata massima di un vocale (s). */
export const MAX_VOICE_S = 60
/** PNG e WebP: li inviano le attività (file già pronti, senza ricompressione). */
export const STILL_MIMES = ['image/png', 'image/webp'] as const
export const isStillMime = (m: string): m is (typeof STILL_MIMES)[number] => (STILL_MIMES as readonly string[]).includes(m)
/** Documenti PDF (menu, listini): solo dalle attività. */
export const PDF_MIME = 'application/pdf'
export type MediaMime =
  | typeof IMAGE_MIME
  | typeof GIF_MIME
  | typeof PDF_MIME
  | (typeof STILL_MIMES)[number]
  | (typeof VIDEO_MIMES)[number]
  | (typeof AUDIO_MIMES)[number]
/** Nome di un documento: senza percorsi né caratteri di controllo. */
export const cleanFileName = (x: unknown): string | undefined => {
  if (typeof x !== 'string') return undefined
  const n = x.replace(/[\p{Cc}/\\]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 80)
  return n || undefined
}
export const isVideoMime = (m: string): m is (typeof VIDEO_MIMES)[number] =>
  (VIDEO_MIMES as readonly string[]).includes(m)

/** Secondi di visibilità per i contenuti a tempo (assente = normale). */
export type ViewTimer = (typeof VIEW_TIMERS)[number]
const isTimer = (x: unknown): x is ViewTimer => (VIEW_TIMERS as readonly unknown[]).includes(x)

/**
 * `mid`: id del messaggio scelto da chi invia. Serve per la conferma di ricezione (`ack`)
 * e per scartare i doppioni quando un messaggio viene reinviato.
 */
export type FileEndReason = 'decline' | 'cancel' | 'failed' | 'done'
const FILE_END: FileEndReason[] = ['decline', 'cancel', 'failed', 'done']
export type Payload =
  | { t: 'req'; n: string; d: string; tags: string[]; text: string; ib: string[]; inv?: string } // richiesta di dialogo (ib: dove ricevo; inv: codice del mio invito personale)
  | { t: 'acc' } // accettata
  | { t: 'dec' } // rifiutata
  | { t: 'bye' } // chat chiusa
  | { t: 'msg'; mid: string; text: string; qr?: string[]; rp?: Reply } // qr: risposte rapide (solo dalle attività); rp: messaggio citato
  | { t: 'menu'; mid: string; cat: Catalog } // listino di un'attività (menu, catalogo, servizi)
  | { t: 'loc'; mid: string; lat: number; lon: number; acc: number; exp: number } // posizione precisa, a tempo
  | { t: 'img'; mid: string; data: string; ttl?: ViewTimer } // foto piccola inline (ripiego), data URL JPEG
  | {
      t: 'blob' // foto o video cifrati su Blossom
      mid: string
      url: string
      sha256: string
      size: number
      key: string
      iv: string
      mime: MediaMime
      name?: string // documenti: nome del file
      ttl?: ViewTimer
      dur?: number // vocali: durata in secondi (i file registrati spesso non la riportano)
    }
  | { t: 'meet'; mid: string; place: string; at: number; lat?: number; lon?: number } // "Ci vediamo qui": proposta d'incontro
  | { t: 'meet-r'; mid: string; ok: boolean } // risposta alla proposta
  | { t: 'rx'; mid: string; e: Reaction | '' } // reazione a un messaggio ('' = tolta)
  | { t: 'dis'; s: number } // messaggi a tempo: nuova durata in secondi (0 = spenti)
  | { t: 'del'; mid: string } // cancella un mio messaggio per tutti
  | { t: 'edit'; mid: string; text: string } // modifica un mio messaggio di testo
  | { t: 'typ'; at: number } // sta scrivendo (at: quando, per scartare le buste ripetute dai relay)
  | { t: 'near'; on: boolean; exp: number } // avvicinamento: chiesto/accettato (on) o fermato; scade a exp (ms)
  | { t: 'near-u'; lat: number; lon: number; acc: number; at: number } // posizione durante l'avvicinamento
  | { t: 'ver-c'; code: string } // verifica di persona: il codice letto sul telefono dell'altra persona
  | { t: 'ver-ok'; ok: boolean } // esito della verifica
  | { t: 'faro'; on: boolean } // ho acceso (o spento) il faro per farmi riconoscere
  | { t: 'card'; pk: string; n: string; k?: string } // biglietto: la mia chiave profilo, per ritrovarmi anche lontano (k: la sua chiave ML-KEM)
  // Roulette: abbinamento reciproco nel giro `slot`, con il profilo (come una richiesta di chat).
  | { t: 'rl'; slot: number; n: string; d: string; tags: string[]; ib: string[] }
  | { t: 'rl-k'; keep: boolean } // dopo i 5 minuti: continuo / chiudo
  // Appuntamento sicuro (a un contatto fidato): inizio/proroga (on), fine con "tutto ok" (ok),
  // posizione periodica, richiesta d'aiuto. Il controllo della scadenza lo fa chi riceve.
  | { t: 'safe'; on: boolean; until: number; with: string; ok?: boolean; m?: 'home'; arr?: boolean } // m: rientro sicuro; arr: arrivato
  | { t: 'help'; lat: number; lon: number; acc: number; at: number } // chiede aiuto a chi ha conosciuto di persona ed è vicino
  | { t: 'safe-u'; lat: number; lon: number; acc: number; at: number }
  | { t: 'safe-sos'; lat: number; lon: number; acc: number; at: number }
  | { t: 'ack'; mid: string } // messaggio ricevuto
  | { t: 'got'; mid: string } // file scaricato: il mittente può cancellarlo dal server
  | { t: 'seen'; mid: string } // contenuto a tempo aperto (e quindi distrutto)
  // Chiamate: audio e video vanno diretti tra i telefoni (WebRTC); qui passano solo offerta e risposta.
  | { t: 'call'; cid: string; video: boolean; stun: boolean; sdp: string; re?: string; k?: string } // k: chiave dei fotogrammi (vedi e2ee.ts) // offerta (re: nuovo tentativo con STUN di quella chiamata)
  | { t: 'call-ans'; cid: string; sdp: string; k?: string } // risposta
  | { t: 'call-end'; cid: string; reason: CallEndReason } // fine, rifiuto, occupato, errore
  | { t: 'call-scr'; cid: string; on: boolean } // condivisione schermo iniziata / finita
  // File di qualsiasi dimensione, diretti tra i telefoni (vedi transfer.ts): proposta, accettazione,
  // connessioni (più in parallelo, un SDP ciascuna), fine.
  | { t: 'ft-req'; fid: string; name: string; size: number; mime: string; k: string; n?: number } // n: cartella con n file (l'elenco passa sul canale diretto)
  | { t: 'ft-acc'; fid: string }
  | { t: 'ft-sdp'; fid: string; offer: boolean; stun: boolean; sdps: string[] }
  | { t: 'ft-end'; fid: string; reason: FileEndReason }
  | { t: 'cap'; dir: boolean } // cosa sa fare il mio dispositivo (dir: ricevere cartelle intere)
  | { t: 'kx' } // "ecco la mia chiave ML-KEM" (nel campo pqk della busta): la tua copia era vecchia
  | { t: 'hb'; on: boolean } // sono online (on) / sono appena uscito: busta effimera, non salvata
  // Chat segreta (vedi secret.ts): proposta, risposta, fine; poi i messaggi cifrati una seconda volta.
  | { t: 'sx-req'; sid: string; ec: string; kem: string }
  | { t: 'sx-acc'; sid: string; ec: string; ct: string }
  | { t: 'sx-end'; sid: string }
  | { t: 'sx'; sid: string; n: number; iv: string; ct: string }
  // Gruppi: vedi GroupPayload.
  | GroupPayload

/**
 * Gruppi senza server: ogni messaggio è cifrato e consegnato a ciascun membro (come una chat
 * privata, uno per uno). Il mittente è autenticato dal sigillo NIP-17: nessuno può parlare a nome
 * di un altro. L'elenco dei membri lo tiene chi ha creato il gruppo (admin); se esce, il ruolo
 * passa al membro successivo nell'elenco, calcolato allo stesso modo da tutti.
 */
export type GroupMember = { pk: string; n: string; ib: string[] }
export type GroupPayload =
  | { t: 'g-inv'; gid: string; name: string; v: number; admin: string; members: GroupMember[]; text: string } // invito (admin → invitato)
  | { t: 'g-join'; gid: string; n: string; ib: string[] } // invito accettato (invitato → admin)
  | { t: 'g-dec'; gid: string } // invito rifiutato
  | { t: 'g-mem'; gid: string; name: string; v: number; admin: string; members: GroupMember[]; ev?: number } // elenco membri (admin → tutti); ev: evento, fine (ms)
  | { t: 'g-leave'; gid: string } // esco dal gruppo (→ tutti)
  | { t: 'g-end'; gid: string } // chi gestisce il gruppo lo elimina (→ tutti)
  | { t: 'g-c'; gid: string; c: ContentPayload } // contenuto (→ tutti)
  | { t: 'g-ack'; gid: string; mid: string } // contenuto ricevuto (→ autore)
  | { t: 'g-got'; gid: string; mid: string } // file scaricato (→ autore)
  | { t: 'g-rx'; gid: string; mid: string; e: Reaction | '' } // reazione (→ tutti, senza conferma)
  | { t: 'g-dis'; gid: string; s: number } // messaggi a tempo del gruppo (solo chi gestisce il gruppo)
  | { t: 'g-del'; gid: string; mid: string } // cancella un mio messaggio per tutti
  | { t: 'g-edit'; gid: string; mid: string; text: string } // modifica un mio messaggio di testo
  | { t: 'g-typ'; gid: string; at: number } // sta scrivendo (→ tutti)
  | { t: 'g-meet-r'; gid: string; mid: string; ok: boolean } // risposta a una proposta d'incontro (→ tutti)
  // Chiamate di gruppo (solo audio): ogni coppia si collega direttamente (maglia completa).
  | { t: 'gc-in'; gid: string; cid: string; stun: boolean } // sono nella chiamata (o: ricollegati a me, con STUN se true)
  | { t: 'gc-out'; gid: string; cid: string } // sono uscito dalla chiamata
  | { t: 'gc-offer'; gid: string; cid: string; sdp: string; stun: boolean; k?: string } // offerta (da chi ha la chiave minore)
  | { t: 'gc-ans'; gid: string; cid: string; sdp: string; k?: string } // risposta
  | { t: 'gc-cam'; gid: string; cid: string; on: boolean; scr?: boolean } // video acceso / spento (scr: è lo schermo)
  // Silent disco: chi fa da DJ manda la musica a ognuno, direttamente (WebRTC, solo ricezione).
  | { t: 'gd-on'; gid: string; sid: string; title: string } // c'è una silent disco (titolo del brano)
  | { t: 'gd-off'; gid: string; sid: string } // finita
  | { t: 'gd-join'; gid: string; sid: string } // voglio ascoltare
  | { t: 'gd-leave'; gid: string; sid: string } // smetto di ascoltare
  | { t: 'gd-offer'; gid: string; sid: string; sdp: string; k?: string } // DJ → ascoltatore (k: chiave della musica, vedi e2ee.ts)
  | { t: 'gd-ans'; gid: string; sid: string; sdp: string; k?: string } // ascoltatore → DJ (k: so decifrare)
  // Onda di luce: colori sincronizzati sugli schermi di tutto il gruppo, dall'istante `at`.
  | { t: 'g-lw'; gid: string; at: number; dur: number; mode: LightMode; pal: number; seed: string }

/** Messaggio citato in una risposta: id (può mancare a chi riceve) e un estratto del testo. */
export type Reply = { m: string; t: string }
export const MAX_QUOTE = 120
/** Durate dei messaggi a tempo, in secondi (0 = spenti). */
export const DISAPPEAR_OPTIONS = [0, 300, 3600, 28800, 86400, 604800] as const
export const isDisappear = (x: unknown): x is number => (DISAPPEAR_OPTIONS as readonly unknown[]).includes(x)
/** Modifica e cancellazione per tutti: solo entro questo tempo dall'invio (come Signal). */
export const EDIT_WINDOW_MS = 24 * 3600_000

function cleanReply(x: unknown): Reply | undefined {
  const r = x as { m?: unknown; t?: unknown } | null
  if (!r || !isMid(r.m) || typeof r.t !== 'string') return undefined
  const t = r.t.replace(/[\p{C}\u200B-\u200F\u2028-\u202F\u2060-\u206F]/gu, ' ').trim().slice(0, MAX_QUOTE)
  return { m: r.m, t }
}

export type LightMode = 'pulse' | 'wave' | 'sparkle'
const LIGHT_MODES: LightMode[] = ['pulse', 'wave', 'sparkle']

export type CallEndReason = 'hangup' | 'decline' | 'busy' | 'failed' | 'timeout'
const CALL_END: CallEndReason[] = ['hangup', 'decline', 'busy', 'failed', 'timeout']
const isSdp = (x: unknown): x is string => typeof x === 'string' && x.startsWith('v=0') && x.length < 20_000

export type ContentPayload = Extract<Payload, { mid: string }> & { t: 'msg' | 'loc' | 'img' | 'blob' | 'meet' | 'menu' }

/** Reazioni possibili: un insieme fisso, così nessuno può mandare testo arbitrario al posto di un'emoji. */
export const REACTIONS = ['❤️', '😂', '👍', '😮', '😢', '🔥'] as const
export type Reaction = (typeof REACTIONS)[number]
const isReaction = (x: unknown): x is Reaction | '' => x === '' || (REACTIONS as readonly unknown[]).includes(x)

/** Luogo dell'incontro: testo breve, senza caratteri invisibili. */
export const MAX_MEET_PLACE = 60
export const cleanPlace = (x: string) =>
  x.normalize('NFC').replace(/[\p{C}\u200B-\u200F\u2028-\u202F\u2060-\u206F]/gu, '').replace(/\s+/g, ' ').trim().slice(0, MAX_MEET_PLACE)

export function encodePayload(p: Payload): string {
  return JSON.stringify({ app: APP_TAG, ...p })
}

const isNum = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x)
const isMid = (x: unknown): x is string => typeof x === 'string' && /^[0-9a-f]{16}$/.test(x)
const isHex64 = (x: unknown): x is string => typeof x === 'string' && /^[0-9a-f]{64}$/.test(x)
const isGroupName = (x: unknown): x is string => typeof x === 'string' && cleanGroupName(x).length >= 1

/** Nome del gruppo: stesse regole del nickname, un po' più lungo. */
export function cleanGroupName(n: string): string {
  return n
    .normalize('NFC')
    .replace(/[\p{C}\u200B-\u200F\u2028-\u202F\u2060-\u206F]/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_GROUP_NAME)
}

/** Chiave dei fotogrammi di una chiamata (32 byte in base64), se c'è. */
const mediaKey = (k: unknown): { k?: string } => (isB64Len(k, 32) ? { k } : {})

function parseMembers(x: unknown): GroupMember[] | null {
  if (!Array.isArray(x) || x.length < 1 || x.length > MAX_EVENT_MEMBERS) return null
  const out: GroupMember[] = []
  for (const m of x) {
    if (!m || !isHex64(m.pk) || typeof m.n !== 'string' || !isValidNick(m.n)) return null
    if (out.some((o) => o.pk === m.pk)) return null
    out.push({ pk: m.pk, n: cleanNick(m.n), ib: cleanInbox(m.ib) })
  }
  return out
}

/** Messaggio della chat segreta cifrato: al massimo una foto inline (ripiego) cifrata, in base64. */
const MAX_SECRET_CT = 48_000

const isB64 = (x: unknown, bytes: number): x is string =>
  typeof x === 'string' && /^[A-Za-z0-9+/]+=*$/.test(x) && x.length === Math.ceil(bytes / 3) * 4

/** Limite sul dato cifrato: il contenuto + 16 byte di tag AES-GCM. */
export const maxBytesFor = (mime: MediaMime) =>
  (isVideoMime(mime) ? MAX_VIDEO_BYTES : isAudioMime(mime) ? MAX_AUDIO_BYTES : MAX_IMAGE_BYTES) + 16

export function decodePayload(content: string): Payload | null {
  let c: Record<string, unknown>
  try {
    c = JSON.parse(content)
  } catch {
    return null
  }
  if (c?.app !== APP_TAG) return null
  const ttl = c.ttl === undefined ? undefined : isTimer(c.ttl) ? c.ttl : null
  if (ttl === null) return null
  switch (c.t) {
    case 'req': {
      if (typeof c.n !== 'string' || typeof c.d !== 'string' || typeof c.text !== 'string') return null
      const prof = cleanProfile({ nick: c.n, description: c.d, tags: strList(c.tags) })
      if (!isValidNick(prof.nick)) return null
      const inv = typeof c.inv === 'string' && /^[0-9a-f]{16}$/.test(c.inv) ? { inv: c.inv } : {}
      return { t: 'req', n: prof.nick, d: prof.description, tags: prof.tags, text: c.text.slice(0, MAX_MESSAGE), ib: cleanInbox(c.ib), ...inv }
    }
    case 'acc':
    case 'dec':
    case 'bye':
      return { t: c.t }
    case 'card': {
      if (!isHex64(c.pk) || typeof c.n !== 'string') return null
      const n = cleanProfile({ nick: c.n, description: '', tags: [] }).nick
      if (!isValidNick(n)) return null
      return isB64Len(c.k, KEM_PK_BYTES) ? { t: 'card', pk: c.pk, n, k: c.k } : { t: 'card', pk: c.pk, n }
    }
    case 'sx-req': {
      const o = { ec: c.ec, kem: c.kem }
      return isHex64(c.sid) && validOffer(o) ? { t: 'sx-req', sid: c.sid, ...o } : null
    }
    case 'sx-acc': {
      const a = { ec: c.ec, ct: c.ct }
      return isHex64(c.sid) && validAnswer(a) ? { t: 'sx-acc', sid: c.sid, ...a } : null
    }
    case 'kx':
      return { t: 'kx' }
    case 'sx-end':
      return isHex64(c.sid) ? { t: 'sx-end', sid: c.sid } : null
    case 'sx':
      if (!isHex64(c.sid) || !Number.isInteger(c.n) || (c.n as number) < 0 || !isB64(c.iv, 12)) return null
      if (typeof c.ct !== 'string' || c.ct.length > MAX_SECRET_CT || !/^[A-Za-z0-9+/]+=*$/.test(c.ct)) return null
      return { t: 'sx', sid: c.sid, n: c.n as number, iv: c.iv as string, ct: c.ct }
    case 'ack':
    case 'got':
    case 'seen':
      return isMid(c.mid) ? { t: c.t, mid: c.mid } : null
    case 'msg':
      if (!isMid(c.mid) || typeof c.text !== 'string' || !c.text.trim()) return null
      return { t: 'msg', mid: c.mid, text: c.text.slice(0, MAX_MESSAGE), ...(cleanQuick(c.qr) ? { qr: cleanQuick(c.qr) } : {}), ...(cleanReply(c.rp) ? { rp: cleanReply(c.rp) } : {}) }
    case 'menu': {
      const cat = cleanCatalog(c.cat)
      return isMid(c.mid) && cat ? { t: 'menu', mid: c.mid, cat } : null
    }
    case 'loc':
      if (!isMid(c.mid) || !isNum(c.lat) || !isNum(c.lon) || !isNum(c.acc) || !isNum(c.exp)) return null
      if (Math.abs(c.lat) > 90 || Math.abs(c.lon) > 180) return null
      return { t: 'loc', mid: c.mid, lat: c.lat, lon: c.lon, acc: c.acc, exp: c.exp }
    case 'img':
      if (!isMid(c.mid) || typeof c.data !== 'string') return null
      if (!c.data.startsWith('data:image/jpeg;base64,') || c.data.length > MAX_PHOTO_B64 + 64) return null
      if (!/^[A-Za-z0-9+/=]+$/.test(c.data.slice(23))) return null
      return { t: 'img', mid: c.mid, data: c.data, ...(ttl ? { ttl } : {}) }
    case 'blob': {
      if (!isMid(c.mid) || typeof c.url !== 'string' || !isHex64(c.sha256) || !isNum(c.size)) return null
      if (typeof c.mime !== 'string' || !(c.mime === IMAGE_MIME || c.mime === GIF_MIME || c.mime === PDF_MIME || isStillMime(c.mime) || isVideoMime(c.mime) || isAudioMime(c.mime))) return null
      const mime = c.mime as MediaMime
      if (c.size <= 0 || c.size > maxBytesFor(mime) || !isB64(c.key, 32) || !isB64(c.iv, 12)) return null
      const dur = isAudioMime(mime) && isNum(c.dur) && c.dur > 0 && c.dur <= MAX_VOICE_S + 2 ? { dur: c.dur } : {}
      const name = mime === PDF_MIME ? cleanFileName(c.name) : undefined
      return {
        t: 'blob', mid: c.mid, url: c.url, sha256: c.sha256, size: c.size, key: c.key, iv: c.iv, mime,
        ...(name ? { name } : {}),
        ...(ttl ? { ttl } : {}),
        ...dur,
      }
    }
    case 'meet': {
      if (!isMid(c.mid) || typeof c.place !== 'string' || !isNum(c.at)) return null
      const place = cleanPlace(c.place)
      if (!place) return null
      const pos = isNum(c.lat) && isNum(c.lon) && Math.abs(c.lat) <= 90 && Math.abs(c.lon) <= 180 ? { lat: c.lat, lon: c.lon } : {}
      return { t: 'meet', mid: c.mid, place, at: c.at, ...pos }
    }
    case 'meet-r':
      return isMid(c.mid) && typeof c.ok === 'boolean' ? { t: 'meet-r', mid: c.mid, ok: c.ok } : null
    case 'rx':
      return isMid(c.mid) && isReaction(c.e) ? { t: 'rx', mid: c.mid, e: c.e } : null
    case 'dis':
      return isDisappear(c.s) ? { t: 'dis', s: c.s } : null
    case 'del':
      return isMid(c.mid) ? { t: 'del', mid: c.mid } : null
    case 'edit':
      return isMid(c.mid) && typeof c.text === 'string' && c.text.trim() ? { t: 'edit', mid: c.mid, text: c.text.slice(0, MAX_MESSAGE) } : null
    case 'typ':
      return isNum(c.at) ? { t: 'typ', at: c.at } : null
    case 'near':
      return typeof c.on === 'boolean' && isNum(c.exp) ? { t: 'near', on: c.on, exp: c.exp } : null
    case 'near-u':
      if (!isNum(c.lat) || !isNum(c.lon) || !isNum(c.acc) || !isNum(c.at)) return null
      if (Math.abs(c.lat) > 90 || Math.abs(c.lon) > 180 || c.acc < 0) return null
      return { t: 'near-u', lat: c.lat, lon: c.lon, acc: c.acc, at: c.at }
    case 'ver-c':
      return typeof c.code === 'string' && /^[0-9]{4}$/.test(c.code) ? { t: 'ver-c', code: c.code } : null
    case 'ver-ok':
      return typeof c.ok === 'boolean' ? { t: 'ver-ok', ok: c.ok } : null
    case 'faro':
      return typeof c.on === 'boolean' ? { t: 'faro', on: c.on } : null
    case 'safe': {
      if (typeof c.on !== 'boolean' || !isNum(c.until) || typeof c.with !== 'string') return null
      const w = cleanNick(c.with)
      return { t: 'safe', on: c.on, until: c.until, with: w || '—', ...(c.ok === true ? { ok: true } : {}), ...(c.m === 'home' ? { m: 'home' as const } : {}), ...(c.arr === true ? { arr: true } : {}) }
    }
    case 'safe-u':
    case 'safe-sos':
    case 'help':
      if (!isNum(c.lat) || !isNum(c.lon) || !isNum(c.acc) || !isNum(c.at)) return null
      if (Math.abs(c.lat) > 90 || Math.abs(c.lon) > 180) return null
      return { t: c.t, lat: c.lat, lon: c.lon, acc: c.acc, at: c.at }
    case 'rl-k':
      return typeof c.keep === 'boolean' ? { t: 'rl-k', keep: c.keep } : null
    case 'rl': {
      if (!isNum(c.slot) || !Number.isInteger(c.slot) || typeof c.n !== 'string' || typeof c.d !== 'string') return null
      const prof = cleanProfile({ nick: c.n, description: c.d, tags: strList(c.tags) })
      if (!isValidNick(prof.nick)) return null
      return { t: 'rl', slot: c.slot, n: prof.nick, d: prof.description, tags: prof.tags, ib: cleanInbox(c.ib) }
    }
    case 'g-dis':
      return isHex64(c.gid) && isDisappear(c.s) ? { t: 'g-dis', gid: c.gid, s: c.s } : null
    case 'g-del':
      return isHex64(c.gid) && isMid(c.mid) ? { t: 'g-del', gid: c.gid, mid: c.mid } : null
    case 'g-edit':
      return isHex64(c.gid) && isMid(c.mid) && typeof c.text === 'string' && c.text.trim()
        ? { t: 'g-edit', gid: c.gid, mid: c.mid, text: c.text.slice(0, MAX_MESSAGE) }
        : null
    case 'g-rx':
      return isHex64(c.gid) && isMid(c.mid) && isReaction(c.e) ? { t: 'g-rx', gid: c.gid, mid: c.mid, e: c.e } : null
    case 'g-typ':
      return isHex64(c.gid) && isNum(c.at) ? { t: 'g-typ', gid: c.gid, at: c.at } : null
    case 'g-meet-r':
      return isHex64(c.gid) && isMid(c.mid) && typeof c.ok === 'boolean' ? { t: 'g-meet-r', gid: c.gid, mid: c.mid, ok: c.ok } : null
    case 'call':
      if (!isMid(c.cid) || typeof c.video !== 'boolean' || typeof c.stun !== 'boolean' || !isSdp(c.sdp)) return null
      return { t: 'call', cid: c.cid, video: c.video, stun: c.stun, sdp: c.sdp, ...(isMid(c.re) ? { re: c.re } : {}), ...mediaKey(c.k) }
    case 'call-ans':
      if (!isMid(c.cid) || !isSdp(c.sdp)) return null
      return { t: 'call-ans', cid: c.cid, sdp: c.sdp, ...mediaKey(c.k) }
    case 'call-end':
      if (!isMid(c.cid) || !CALL_END.includes(c.reason as CallEndReason)) return null
      return { t: 'call-end', cid: c.cid, reason: c.reason as CallEndReason }
    case 'call-scr':
      return isMid(c.cid) && typeof c.on === 'boolean' ? { t: 'call-scr', cid: c.cid, on: c.on } : null
    case 'ft-req':
      if (!isMid(c.fid) || typeof c.name !== 'string' || !Number.isSafeInteger(c.size) || (c.size as number) < 0 || !isB64Len(c.k, 32)) return null
      return {
        t: 'ft-req', fid: c.fid, name: cleanFileName(c.name) ?? 'file', size: c.size as number, k: c.k,
        mime: typeof c.mime === 'string' && /^[\w.+-]+\/[\w.+-]+$/.test(c.mime) && c.mime.length <= 100 ? c.mime : 'application/octet-stream',
        ...(Number.isSafeInteger(c.n) && (c.n as number) > 0 ? { n: c.n as number } : {}),
      }
    case 'ft-acc':
      return isMid(c.fid) ? { t: 'ft-acc', fid: c.fid } : null
    case 'cap':
      return typeof c.dir === 'boolean' ? { t: 'cap', dir: c.dir } : null
    case 'hb':
      return typeof c.on === 'boolean' ? { t: 'hb', on: c.on } : null
    case 'ft-sdp': {
      const sdps = Array.isArray(c.sdps) ? c.sdps : []
      if (!isMid(c.fid) || typeof c.offer !== 'boolean' || typeof c.stun !== 'boolean' || !sdps.length || sdps.length > 8 || !sdps.every(isSdp)) return null
      return { t: 'ft-sdp', fid: c.fid, offer: c.offer, stun: c.stun, sdps: sdps as string[] }
    }
    case 'ft-end':
      return isMid(c.fid) && FILE_END.includes(c.reason as FileEndReason) ? { t: 'ft-end', fid: c.fid, reason: c.reason as FileEndReason } : null
    case 'g-inv':
    case 'g-mem': {
      if (!isHex64(c.gid) || !isGroupName(c.name) || !isHex64(c.admin)) return null
      if (typeof c.v !== 'number' || !Number.isInteger(c.v) || c.v < 1) return null
      const members = parseMembers(c.members)
      if (!members || !members.some((m) => m.pk === c.admin)) return null
      const base = { gid: c.gid, name: cleanGroupName(c.name), v: c.v, admin: c.admin, members }
      if (c.t === 'g-mem') return { t: 'g-mem', ...base, ...(isNum(c.ev) && c.ev > 0 ? { ev: c.ev } : {}) }
      return { t: 'g-inv', ...base, text: typeof c.text === 'string' ? c.text.slice(0, MAX_MESSAGE) : '' }
    }
    case 'g-join':
      if (!isHex64(c.gid) || typeof c.n !== 'string' || !isValidNick(c.n)) return null
      return { t: 'g-join', gid: c.gid, n: cleanNick(c.n), ib: cleanInbox(c.ib) }
    case 'g-dec':
    case 'g-leave':
    case 'g-end':
      return isHex64(c.gid) ? { t: c.t, gid: c.gid } : null
    case 'g-ack':
    case 'g-got':
      return isHex64(c.gid) && isMid(c.mid) ? { t: c.t, gid: c.gid, mid: c.mid } : null
    case 'gc-in':
      if (!isHex64(c.gid) || !isMid(c.cid) || typeof c.stun !== 'boolean') return null
      return { t: 'gc-in', gid: c.gid, cid: c.cid, stun: c.stun }
    case 'gc-out':
      return isHex64(c.gid) && isMid(c.cid) ? { t: 'gc-out', gid: c.gid, cid: c.cid } : null
    case 'gc-offer':
      if (!isHex64(c.gid) || !isMid(c.cid) || !isSdp(c.sdp) || typeof c.stun !== 'boolean') return null
      return { t: 'gc-offer', gid: c.gid, cid: c.cid, sdp: c.sdp, stun: c.stun, ...mediaKey(c.k) }
    case 'gc-ans':
      if (!isHex64(c.gid) || !isMid(c.cid) || !isSdp(c.sdp)) return null
      return { t: 'gc-ans', gid: c.gid, cid: c.cid, sdp: c.sdp, ...mediaKey(c.k) }
    case 'gc-cam':
      if (!isHex64(c.gid) || !isMid(c.cid) || typeof c.on !== 'boolean') return null
      return { t: 'gc-cam', gid: c.gid, cid: c.cid, on: c.on, ...(c.scr === true ? { scr: true } : {}) }
    case 'gd-on':
      if (!isHex64(c.gid) || !isMid(c.sid) || typeof c.title !== 'string') return null
      return { t: 'gd-on', gid: c.gid, sid: c.sid, title: c.title.replace(/[\p{C}]/gu, '').trim().slice(0, 80) }
    case 'gd-off':
    case 'gd-join':
    case 'gd-leave':
      return isHex64(c.gid) && isMid(c.sid) ? { t: c.t, gid: c.gid, sid: c.sid } : null
    case 'gd-offer':
    case 'gd-ans':
      if (!isHex64(c.gid) || !isMid(c.sid) || !isSdp(c.sdp)) return null
      if (c.t === 'gd-ans') return { t: 'gd-ans', gid: c.gid, sid: c.sid, sdp: c.sdp, ...(c.k === '1' ? { k: '1' } : {}) }
      return { t: 'gd-offer', gid: c.gid, sid: c.sid, sdp: c.sdp, ...mediaKey(c.k) }
    case 'g-lw':
      if (!isHex64(c.gid) || !isNum(c.at) || !isNum(c.dur) || !LIGHT_MODES.includes(c.mode as LightMode) || !isMid(c.seed)) return null
      return { t: 'g-lw', gid: c.gid, at: c.at, dur: Math.min(180, Math.max(10, Math.round(c.dur))), mode: c.mode as LightMode, pal: isNum(c.pal) ? Math.abs(Math.round(c.pal)) % 4 : 0, seed: c.seed }
    case 'g-c': {
      if (!isHex64(c.gid) || !c.c || typeof c.c !== 'object') return null
      // Il contenuto ha le stesse regole dei messaggi privati.
      const inner = decodePayload(JSON.stringify({ ...(c.c as object), app: APP_TAG }))
      if (!inner || !(inner.t === 'msg' || inner.t === 'loc' || inner.t === 'img' || inner.t === 'blob' || inner.t === 'meet')) return null
      return { t: 'g-c', gid: c.gid, c: inner }
    }
    default:
      return null
  }
}
