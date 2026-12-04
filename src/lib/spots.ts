import ngeohash from 'ngeohash'
import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js'

/**
 * Tracce: messaggi lasciati in un punto preciso (cella geohash a 8 caratteri, circa 38 × 19 m).
 *
 * L'evento non porta la posizione: solo un'etichetta `x` = hash della cella, e il testo cifrato
 * con una chiave ricavata dalla cella. Lo legge chi si trova lì (la propria cella o quelle
 * accanto, circa 100 m) perché sa calcolare etichetta e chiave. Non è un segreto vero: chi conosce
 * il meccanismo può provare tutte le celle di una zona. Serve a non esporre le tracce a chi sfoglia
 * i relay, non a nasconderle.
 */
export const SPOT_PRECISION = 8

export const spotCell = (lat: number, lon: number) => ngeohash.encode(lat, lon, SPOT_PRECISION)

export const spotTag = (cell: string) => placeTag('spot', cell)

/**
 * Etichetta e chiave di un luogo, per tipo: 'spot' (tracce, cella da 8 caratteri) e 'room'
 * (stanza del posto, cella da 7). Chi è lì le calcola; i relay vedono solo un hash.
 */
export const placeTag = (kind: 'spot' | 'room', cell: string) => bytesToHex(sha256(utf8ToBytes(`duepassiqui:${kind}:${cell}`))).slice(0, 32)
export const ROOM_PRECISION = 7
export const roomCell = (lat: number, lon: number) => ngeohash.encode(lat, lon, ROOM_PRECISION)

/** Le celle da cui una traccia si legge: la mia e le 8 intorno. */
export const spotCellsAround = (cell: string) => [cell, ...ngeohash.neighbors(cell)]

const b64 = (u: Uint8Array) => btoa(String.fromCharCode(...u))
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0))

function spotKey(cell: string, kind: 'spot' | 'room' = 'spot') {
  const raw = sha256(utf8ToBytes(`duepassiqui:${kind}-key:${cell}`))
  return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt'])
}

export async function sealSpot(cell: string, data: object, kind: 'spot' | 'room' = 'spot'): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await spotKey(cell, kind), utf8ToBytes(JSON.stringify(data))))
  return `${b64(iv)}.${b64(ct)}`
}

export async function openSpot(cell: string, content: string, kind: 'spot' | 'room' = 'spot'): Promise<Record<string, unknown> | null> {
  const [iv, ct] = content.split('.')
  if (!iv || !ct || content.length > 8000) return null
  try {
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(iv) }, await spotKey(cell, kind), unb64(ct))
    const j = JSON.parse(new TextDecoder().decode(pt))
    return j && typeof j === 'object' ? j : null
  } catch {
    return null
  }
}

// ---------- Raccolta: le tracce trovate restano su questo dispositivo ----------

const FOUND_KEY = 'duepassiqui.found'
export type FoundSpot = { id: string; text: string; nick: string; at: number; foundAt: number; img?: boolean }

export function loadFound(): FoundSpot[] {
  try {
    const x = JSON.parse(localStorage.getItem(FOUND_KEY) ?? '[]')
    return Array.isArray(x) ? x.filter((f) => f && typeof f.id === 'string' && typeof f.text === 'string') : []
  } catch {
    return []
  }
}

export function saveFound(list: FoundSpot[]) {
  try {
    localStorage.setItem(FOUND_KEY, JSON.stringify(list.slice(-200)))
  } catch {
    /* ignora */
  }
}

// ---------- Capsula del tempo (drand) ----------
//
// Il contenuto di una capsula è cifrato "a tempo" con tlock: la chiave la pubblica la rete drand
// (League of Entropy) al giro corrispondente all'ora scelta. Prima nessuno può aprirla, nemmeno
// chi l'ha scritta. La libreria si carica solo quando serve.

export async function timeSeal(openAt: number, data: object): Promise<string> {
  const { timelockEncrypt, mainnetClient, roundAt, Buffer } = await import('tlock-js')
  const client = mainnetClient()
  const round = roundAt(openAt, await client.chain().info())
  return timelockEncrypt(round, Buffer.from(JSON.stringify(data)), client)
}

/** Null se è troppo presto o se drand non risponde (si riprova più tardi). */
export async function timeOpen(ciphertext: string): Promise<Record<string, unknown> | null> {
  try {
    const { timelockDecrypt, mainnetClient } = await import('tlock-js')
    const j = JSON.parse((await timelockDecrypt(ciphertext, mainnetClient())).toString())
    return j && typeof j === 'object' ? j : null
  } catch {
    return null
  }
}
