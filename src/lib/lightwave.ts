import { sha256 } from '@noble/hashes/sha2.js'
import { utf8ToBytes } from '@noble/hashes/utils.js'
import type { LightMode } from './protocol'

/**
 * Onda di luce: per qualche decina di secondi gli schermi del gruppo cambiano colore insieme.
 * In rete passa un solo messaggio (inizio, durata, effetto, tavolozza, seme); ogni telefono
 * calcola da sé il proprio colore istante per istante, con l'orologio di sistema.
 *  - pulse:   tutti lo stesso colore, a tempo;
 *  - wave:    un'onda che passa da un telefono all'altro, nell'ordine di ingresso nel gruppo;
 *  - sparkle: ognuno un colore diverso, come stelle che si accendono.
 * Un cambio ogni 600 ms (meno di 2 al secondo, sotto la soglia di rischio per l'epilessia
 * fotosensibile), con passaggio morbido.
 */

export const BEAT_MS = 600

export const PALETTES = [
  ['#ff2d55', '#ff9500', '#ffd60a', '#bf5af2'],
  ['#0a84ff', '#64d2ff', '#30d158', '#5e5ce6'],
  ['#ff3b30', '#ff9500', '#ffcc00', '#ff2d55'],
  ['#ff3b30', '#ff9500', '#ffd60a', '#30d158', '#64d2ff', '#0a84ff', '#5e5ce6', '#bf5af2'],
]

export type LightShow = { gid: string; at: number; dur: number; mode: LightMode; pal: number; seed: string; idx: number; n: number }

const h = (s: string) => sha256(utf8ToBytes(s))

export function lightColor(show: LightShow, t: number): { color: string; level: number } {
  const pal = PALETTES[show.pal] ?? PALETTES[0]
  const beat = Math.floor((t - show.at) / BEAT_MS)
  if (show.mode === 'pulse') {
    return { color: pal[(beat + h(show.seed)[0]) % pal.length], level: beat % 2 ? 0.75 : 1 }
  }
  if (show.mode === 'wave') {
    // Ognuno è sfasato in base alla sua posizione: il colore "scorre" lungo il gruppo.
    const phase = (t - show.at) / BEAT_MS - (show.idx / Math.max(1, show.n)) * pal.length
    const k = Math.floor(phase)
    return { color: pal[((k % pal.length) + pal.length) % pal.length], level: 0.55 + 0.45 * Math.abs(Math.sin((phase * Math.PI) / 2)) }
  }
  const r = h(`${show.seed}:${beat}:${show.idx}`)
  return { color: pal[r[0] % pal.length], level: 0.35 + (r[1] / 255) * 0.65 }
}

// ---------- Stato (spettacolo in arrivo o in corso) ----------

let current: LightShow | null = null
const listeners = new Set<() => void>()

export const lightwave = {
  subscribe: (f: () => void) => (listeners.add(f), () => listeners.delete(f)),
  get: () => current,
  start(show: LightShow) {
    current = show
    listeners.forEach((f) => f())
  },
  stop() {
    current = null
    listeners.forEach((f) => f())
  },
}
