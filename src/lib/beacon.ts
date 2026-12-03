import { getConversationKey } from 'nostr-tools/nip44'
import { sha256 } from '@noble/hashes/sha2.js'
import { concatBytes, utf8ToBytes } from '@noble/hashes/utils.js'

/**
 * Faro: i due telefoni mostrano gli stessi colori nello stesso momento, così ci si riconosce in
 * mezzo alla gente. Colori e simbolo derivano dalla chiave di conversazione NIP-44, che le due
 * persone calcolano da sole (la mia chiave privata + la sua pubblica): non passa nulla in rete.
 * Il colore cambia una volta al secondo (sotto la soglia di 3 lampi al secondo, a rischio per chi
 * soffre di epilessia fotosensibile), con l'orologio del telefono.
 */

export const BEACON_COLORS = ['#ff3b30', '#ff9500', '#ffd60a', '#30d158', '#00c7be', '#0a84ff', '#bf5af2', '#ff2d55'] as const
export const BEACON_SYMBOLS = ['★', '●', '▲', '■', '◆', '♥', '✚', '☾'] as const

export type BeaconSeed = Uint8Array

export const beaconSeed = (mySk: Uint8Array, theirPk: string): BeaconSeed => getConversationKey(mySk, theirPk)

const pick = (seed: BeaconSeed, label: string, n: number) => sha256(concatBytes(seed, utf8ToBytes(label)))[0] % n

/** Firma fissa della coppia: due colori e un simbolo, uguali su entrambi i telefoni. */
export function beaconSignature(seed: BeaconSeed) {
  const a = pick(seed, 'faro:a', BEACON_COLORS.length)
  let b = pick(seed, 'faro:b', BEACON_COLORS.length)
  if (b === a) b = (b + 3) % BEACON_COLORS.length
  return { a: BEACON_COLORS[a], b: BEACON_COLORS[b], symbol: BEACON_SYMBOLS[pick(seed, 'faro:s', BEACON_SYMBOLS.length)] }
}

/** Colore di sfondo per il secondo `t` (ms). */
export function beaconColor(seed: BeaconSeed, t: number) {
  const s = Math.floor(t / 1000)
  const n = BEACON_COLORS.length
  const prev = pick(seed, `faro:${s - 1}`, n)
  const cur = pick(seed, `faro:${s}`, n)
  // Mai lo stesso colore due secondi di fila: il cambio si nota meglio.
  return BEACON_COLORS[cur === prev ? (cur + 1 + (s % (n - 1))) % n : cur]
}
