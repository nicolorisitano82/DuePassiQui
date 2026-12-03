import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js'

/**
 * Roulette: abbinamento casuale tra chi è vicino e ha premuto "Sorprendimi", senza nessuno che
 * faccia da arbitro. Ogni 20 secondi cambia il "giro": ognuno ordina le chiavi di chi cerca
 * (compresa la propria) con un hash di chiave + giro e si abbina con chi gli sta accanto (1°-2°,
 * 3°-4°…). Tutti ottengono lo stesso ordine; se due persone non vedono gli stessi partecipanti
 * (distanze diverse), l'abbinamento vale solo se è reciproco: ognuno manda `rl` al proprio
 * compagno e la chat si apre quando arriva anche quello dell'altro.
 */
export const ROULETTE_SLOT_MS = 20_000
export const ROULETTE_CHAT_MS = 5 * 60_000
/** Dopo i 5 minuti: tempo per decidere se continuare. */
export const ROULETTE_DECIDE_MS = 60_000
/** Quanto resta attivo "Sorprendimi" senza abbinamenti. */
export const ROULETTE_SEEK_MS = 3 * 60_000

export const rouletteSlot = (t = Date.now()) => Math.floor(t / ROULETTE_SLOT_MS)

export function roulettePartner(me: string, seekers: string[], slot: number): string | null {
  const all = [...new Set([me, ...seekers])]
  const rank = (pk: string) => bytesToHex(sha256(utf8ToBytes(`${pk}:${slot}`)))
  const order = all.map((pk) => [rank(pk), pk] as const).sort((a, b) => (a[0] < b[0] ? -1 : 1)).map((x) => x[1])
  const i = order.indexOf(me)
  const j = i % 2 === 0 ? i + 1 : i - 1
  return order[j] ?? null
}
