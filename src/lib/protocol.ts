import { getPow } from 'nostr-tools/nip13'
import type { NostrEvent } from 'nostr-tools/pure'
import {
  APP_TAG,
  KIND_PRESENCE,
  MAX_DESCRIPTION,
  MAX_BLOB_BYTES,
  MAX_MESSAGE,
  MAX_PHOTO_B64,
  MAX_TAGS,
  POW_DIFFICULTY,
  PRESENCE_MAX_AGE_S,
} from './config'

// ---------- Presenza (pubblica, nella cella geohash) ----------

export type Profile = { description: string; tags: string[] }

export type Presence = Profile & { pubkey: string; cell: string; at: number }

export function presenceContent(p: Profile): string {
  return JSON.stringify({ app: APP_TAG, d: p.description, t: p.tags })
}

export function cleanProfile(p: Profile): Profile {
  return {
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

/** Valida un annuncio ricevuto. Null se non valido / spam / vecchio. */
export function parsePresence(ev: NostrEvent, nowSec: number): Presence | Leave | null {
  if (ev.kind !== KIND_PRESENCE) return null
  if (getPow(ev.id) < POW_DIFFICULTY) return null
  if (nowSec - ev.created_at > PRESENCE_MAX_AGE_S || ev.created_at - nowSec > 30) return null
  if (!ev.tags.some((t) => t[0] === 't' && t[1] === APP_TAG)) return null
  const cell = ev.tags.find((t) => t[0] === 'g')?.[1]
  if (!cell) return null
  try {
    const c = JSON.parse(ev.content)
    if (c?.app === APP_TAG && c.gone === true) return { gone: true, pubkey: ev.pubkey, at: ev.created_at * 1000 }
    if (c?.app !== APP_TAG || typeof c.d !== 'string' || !Array.isArray(c.t)) return null
    const prof = cleanProfile({ description: c.d, tags: c.t.filter((x: unknown) => typeof x === 'string') })
    if (!prof.description) return null
    return { ...prof, pubkey: ev.pubkey, cell, at: ev.created_at * 1000 }
  } catch {
    return null
  }
}

// ---------- Messaggi privati (dentro gift wrap NIP-17) ----------

/**
 * `mid`: id del messaggio scelto da chi invia. Serve per la conferma di ricezione (`ack`)
 * e per scartare i doppioni quando un messaggio viene reinviato.
 */
export type Payload =
  | { t: 'req'; d: string; tags: string[]; text: string } // richiesta di dialogo
  | { t: 'acc' } // accettata
  | { t: 'dec' } // rifiutata
  | { t: 'bye' } // chat chiusa
  | { t: 'msg'; mid: string; text: string }
  | { t: 'loc'; mid: string; lat: number; lon: number; acc: number; exp: number } // posizione precisa, a tempo
  | { t: 'img'; mid: string; data: string } // foto piccola inline (ripiego), data URL JPEG
  | { t: 'blob'; mid: string; url: string; sha256: string; size: number; key: string; iv: string } // foto cifrata su Blossom
  | { t: 'ack'; mid: string } // messaggio ricevuto
  | { t: 'got'; mid: string } // foto scaricata: il mittente può cancellarla dal server

export type ContentPayload = Extract<Payload, { mid: string }> & { t: 'msg' | 'loc' | 'img' | 'blob' }

export function encodePayload(p: Payload): string {
  return JSON.stringify({ app: APP_TAG, ...p })
}

const isNum = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x)
const isMid = (x: unknown): x is string => typeof x === 'string' && /^[0-9a-f]{16}$/.test(x)
const isHex64 = (x: unknown): x is string => typeof x === 'string' && /^[0-9a-f]{64}$/.test(x)
const isB64 = (x: unknown, bytes: number): x is string =>
  typeof x === 'string' && /^[A-Za-z0-9+/]+=*$/.test(x) && x.length === Math.ceil(bytes / 3) * 4

export function decodePayload(content: string): Payload | null {
  let c: Record<string, unknown>
  try {
    c = JSON.parse(content)
  } catch {
    return null
  }
  if (c?.app !== APP_TAG) return null
  switch (c.t) {
    case 'req': {
      if (typeof c.d !== 'string' || typeof c.text !== 'string' || !Array.isArray(c.tags)) return null
      const prof = cleanProfile({ description: c.d, tags: c.tags.filter((x) => typeof x === 'string') })
      return { t: 'req', d: prof.description, tags: prof.tags, text: c.text.slice(0, MAX_MESSAGE) }
    }
    case 'acc':
    case 'dec':
    case 'bye':
      return { t: c.t }
    case 'ack':
    case 'got':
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
      return { t: 'img', mid: c.mid, data: c.data }
    case 'blob':
      if (!isMid(c.mid) || typeof c.url !== 'string' || !isHex64(c.sha256) || !isNum(c.size)) return null
      if (c.size <= 0 || c.size > MAX_BLOB_BYTES || !isB64(c.key, 32) || !isB64(c.iv, 12)) return null
      return { t: 'blob', mid: c.mid, url: c.url, sha256: c.sha256, size: c.size, key: c.key, iv: c.iv }
    default:
      return null
  }
}
