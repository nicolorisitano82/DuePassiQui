/**
 * Avvio "a caldo": quello che serve per tornare visibili in un attimo quando l'app riparte da
 * zero (su iPhone il sistema chiude spesso la PWA in background e la riapertura ricomincia tutto).
 *
 * - Esito della verifica dei relay: per mezz'ora si riparte da quello, ricontrollando in
 *   background, invece di aspettare il relay più lento (fino a 12 s).
 * - Ultima zona (cella di ~1 km, la stessa che esce negli annunci; mai la posizione precisa): per
 *   un quarto d'ora si riparte da lì mentre il GPS si scalda, poi la posizione vera la corregge.
 *   Solo con "Ricorda le chat" attivo; si cancella con "Disattiva".
 */

const HEALTH_KEY = 'duepassiqui.relayHealth'
const CELL_KEY = 'duepassiqui.lastCell'
export const HEALTH_MAX_AGE_MS = 30 * 60_000
export const CELL_MAX_AGE_MS = 15 * 60_000

type Health = { at: number; pools: string; ok: string[] }

const poolsKey = (pools: string[]) => [...pools].sort().join(' ')

/** Relay funzionanti all'ultima verifica (stessi pool, non troppo vecchia). */
export function cachedHealth(pools: string[]): Set<string> | null {
  try {
    const h = JSON.parse(localStorage.getItem(HEALTH_KEY) ?? 'null') as Health | null
    if (!h || h.pools !== poolsKey(pools) || Date.now() - h.at > HEALTH_MAX_AGE_MS || !Array.isArray(h.ok)) return null
    return h.ok.length ? new Set(h.ok) : null
  } catch {
    return null
  }
}

export function saveHealth(pools: string[], ok: Set<string>) {
  try {
    localStorage.setItem(HEALTH_KEY, JSON.stringify({ at: Date.now(), pools: poolsKey(pools), ok: [...ok] } satisfies Health))
  } catch {
    /* storage pieno o bloccato */
  }
}

export function lastCell(): string | null {
  try {
    const c = JSON.parse(localStorage.getItem(CELL_KEY) ?? 'null') as { cell?: unknown; at?: unknown } | null
    if (!c || typeof c.cell !== 'string' || !/^[0-9b-hjkmnp-z]{4,9}$/.test(c.cell) || typeof c.at !== 'number') return null
    return Date.now() - c.at <= CELL_MAX_AGE_MS ? c.cell : null
  } catch {
    return null
  }
}

export function saveLastCell(cell: string) {
  try {
    localStorage.setItem(CELL_KEY, JSON.stringify({ cell, at: Date.now() }))
  } catch {
    /* ignora */
  }
}

export function forgetLastCell() {
  try {
    localStorage.removeItem(CELL_KEY)
  } catch {
    /* ignora */
  }
}

/** App aperta dalla schermata Home (PWA installata). */
export function isStandalone(): boolean {
  return (
    (typeof matchMedia !== 'undefined' && matchMedia('(display-mode: standalone)').matches) ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  )
}
