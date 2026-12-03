import { getPow } from 'nostr-tools/nip13'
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
  MIN_NICK,
  POW_DIFFICULTY,
  PRESENCE_MAX_AGE_S,
  INBOX_POOL,
  DEFAULT_RADIUS_KM,
  GEOHASH_PRECISION,
  MAX_GROUP_MEMBERS,
  MAX_GROUP_NAME,
  RADIUS_OPTIONS,
  VIEW_TIMERS,
} from './config'

// ---------- Presenza (pubblica, nella cella geohash) ----------

export type Profile = { nick: string; description: string; tags: string[] }

/** inbox: relay su cui la persona riceve i messaggi (solo relay della lista ufficiale). */
export type Presence = Profile & { pubkey: string; cell: string; at: number; radius: number; inbox: string[] }

/** Tiene solo relay della lista ufficiale: un elenco arbitrario farebbe collegare a server scelti da altri. */
export const cleanInbox = (x: unknown): string[] =>
  Array.isArray(x) ? [...new Set(x.filter((u): u is string => typeof u === 'string' && INBOX_POOL.includes(u)))].slice(0, 8) : []

export type Radius = (typeof RADIUS_OPTIONS)[number]
export const isRadius = (x: unknown): x is Radius => (RADIUS_OPTIONS as readonly unknown[]).includes(x)

/** `r`: distanza scelta (km). Serve a chi riceve per applicare la visibilità reciproca. */
export function presenceContent(p: Profile, radius: Radius, inbox: string[]): string {
  return JSON.stringify({ app: APP_TAG, n: p.nick, d: p.description, t: p.tags, r: radius, ib: inbox })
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
    return { ...prof, pubkey: ev.pubkey, cell, at: ev.created_at * 1000, radius, inbox }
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
export type MediaMime = typeof IMAGE_MIME | typeof GIF_MIME | (typeof VIDEO_MIMES)[number]
export const isVideoMime = (m: string): m is (typeof VIDEO_MIMES)[number] =>
  (VIDEO_MIMES as readonly string[]).includes(m)

/** Secondi di visibilità per i contenuti a tempo (assente = normale). */
export type ViewTimer = (typeof VIEW_TIMERS)[number]
const isTimer = (x: unknown): x is ViewTimer => (VIEW_TIMERS as readonly unknown[]).includes(x)

/**
 * `mid`: id del messaggio scelto da chi invia. Serve per la conferma di ricezione (`ack`)
 * e per scartare i doppioni quando un messaggio viene reinviato.
 */
export type Payload =
  | { t: 'req'; n: string; d: string; tags: string[]; text: string; ib: string[] } // richiesta di dialogo (ib: dove ricevo)
  | { t: 'acc' } // accettata
  | { t: 'dec' } // rifiutata
  | { t: 'bye' } // chat chiusa
  | { t: 'msg'; mid: string; text: string }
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
      ttl?: ViewTimer
    }
  | { t: 'ack'; mid: string } // messaggio ricevuto
  | { t: 'got'; mid: string } // file scaricato: il mittente può cancellarlo dal server
  | { t: 'seen'; mid: string } // contenuto a tempo aperto (e quindi distrutto)
  // Chiamate: audio e video vanno diretti tra i telefoni (WebRTC); qui passano solo offerta e risposta.
  | { t: 'call'; cid: string; video: boolean; stun: boolean; sdp: string } // offerta di chiamata
  | { t: 'call-ans'; cid: string; sdp: string } // risposta
  | { t: 'call-end'; cid: string; reason: CallEndReason } // fine, rifiuto, occupato, errore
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
  | { t: 'g-mem'; gid: string; name: string; v: number; admin: string; members: GroupMember[] } // elenco membri (admin → tutti)
  | { t: 'g-leave'; gid: string } // esco dal gruppo (→ tutti)
  | { t: 'g-c'; gid: string; c: ContentPayload } // contenuto (→ tutti)
  | { t: 'g-ack'; gid: string; mid: string } // contenuto ricevuto (→ autore)
  | { t: 'g-got'; gid: string; mid: string } // file scaricato (→ autore)
  // Chiamate di gruppo (solo audio): ogni coppia si collega direttamente (maglia completa).
  | { t: 'gc-in'; gid: string; cid: string; stun: boolean } // sono nella chiamata (o: ricollegati a me, con STUN se true)
  | { t: 'gc-out'; gid: string; cid: string } // sono uscito dalla chiamata
  | { t: 'gc-offer'; gid: string; cid: string; sdp: string; stun: boolean } // offerta (da chi ha la chiave minore)
  | { t: 'gc-ans'; gid: string; cid: string; sdp: string } // risposta

export type CallEndReason = 'hangup' | 'decline' | 'busy' | 'failed' | 'timeout'
const CALL_END: CallEndReason[] = ['hangup', 'decline', 'busy', 'failed', 'timeout']
const isSdp = (x: unknown): x is string => typeof x === 'string' && x.startsWith('v=0') && x.length < 20_000

export type ContentPayload = Extract<Payload, { mid: string }> & { t: 'msg' | 'loc' | 'img' | 'blob' }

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

function parseMembers(x: unknown): GroupMember[] | null {
  if (!Array.isArray(x) || x.length < 1 || x.length > MAX_GROUP_MEMBERS) return null
  const out: GroupMember[] = []
  for (const m of x) {
    if (!m || !isHex64(m.pk) || typeof m.n !== 'string' || !isValidNick(m.n)) return null
    if (out.some((o) => o.pk === m.pk)) return null
    out.push({ pk: m.pk, n: cleanNick(m.n), ib: cleanInbox(m.ib) })
  }
  return out
}

const isB64 = (x: unknown, bytes: number): x is string =>
  typeof x === 'string' && /^[A-Za-z0-9+/]+=*$/.test(x) && x.length === Math.ceil(bytes / 3) * 4

/** Limite sul dato cifrato: il contenuto + 16 byte di tag AES-GCM. */
export const maxBytesFor = (mime: MediaMime) => (isVideoMime(mime) ? MAX_VIDEO_BYTES : MAX_IMAGE_BYTES) + 16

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
      return { t: 'req', n: prof.nick, d: prof.description, tags: prof.tags, text: c.text.slice(0, MAX_MESSAGE), ib: cleanInbox(c.ib) }
    }
    case 'acc':
    case 'dec':
    case 'bye':
      return { t: c.t }
    case 'ack':
    case 'got':
    case 'seen':
      return isMid(c.mid) ? { t: c.t, mid: c.mid } : null
    case 'msg':
      if (!isMid(c.mid) || typeof c.text !== 'string' || !c.text.trim()) return null
      return { t: 'msg', mid: c.mid, text: c.text.slice(0, MAX_MESSAGE) }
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
      if (typeof c.mime !== 'string' || !(c.mime === IMAGE_MIME || c.mime === GIF_MIME || isVideoMime(c.mime))) return null
      const mime = c.mime as MediaMime
      if (c.size <= 0 || c.size > maxBytesFor(mime) || !isB64(c.key, 32) || !isB64(c.iv, 12)) return null
      return {
        t: 'blob', mid: c.mid, url: c.url, sha256: c.sha256, size: c.size, key: c.key, iv: c.iv, mime,
        ...(ttl ? { ttl } : {}),
      }
    }
    case 'call':
      if (!isMid(c.cid) || typeof c.video !== 'boolean' || typeof c.stun !== 'boolean' || !isSdp(c.sdp)) return null
      return { t: 'call', cid: c.cid, video: c.video, stun: c.stun, sdp: c.sdp }
    case 'call-ans':
      if (!isMid(c.cid) || !isSdp(c.sdp)) return null
      return { t: 'call-ans', cid: c.cid, sdp: c.sdp }
    case 'call-end':
      if (!isMid(c.cid) || !CALL_END.includes(c.reason as CallEndReason)) return null
      return { t: 'call-end', cid: c.cid, reason: c.reason as CallEndReason }
    case 'g-inv':
    case 'g-mem': {
      if (!isHex64(c.gid) || !isGroupName(c.name) || !isHex64(c.admin)) return null
      if (typeof c.v !== 'number' || !Number.isInteger(c.v) || c.v < 1) return null
      const members = parseMembers(c.members)
      if (!members || !members.some((m) => m.pk === c.admin)) return null
      const base = { gid: c.gid, name: cleanGroupName(c.name), v: c.v, admin: c.admin, members }
      if (c.t === 'g-mem') return { t: 'g-mem', ...base }
      return { t: 'g-inv', ...base, text: typeof c.text === 'string' ? c.text.slice(0, MAX_MESSAGE) : '' }
    }
    case 'g-join':
      if (!isHex64(c.gid) || typeof c.n !== 'string' || !isValidNick(c.n)) return null
      return { t: 'g-join', gid: c.gid, n: cleanNick(c.n), ib: cleanInbox(c.ib) }
    case 'g-dec':
    case 'g-leave':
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
      return { t: 'gc-offer', gid: c.gid, cid: c.cid, sdp: c.sdp, stun: c.stun }
    case 'gc-ans':
      if (!isHex64(c.gid) || !isMid(c.cid) || !isSdp(c.sdp)) return null
      return { t: 'gc-ans', gid: c.gid, cid: c.cid, sdp: c.sdp }
    case 'g-c': {
      if (!isHex64(c.gid) || !c.c || typeof c.c !== 'object') return null
      // Il contenuto ha le stesse regole dei messaggi privati.
      const inner = decodePayload(JSON.stringify({ ...(c.c as object), app: APP_TAG }))
      if (!inner || !(inner.t === 'msg' || inner.t === 'loc' || inner.t === 'img' || inner.t === 'blob')) return null
      return { t: 'g-c', gid: c.gid, c: inner }
    }
    default:
      return null
  }
}
