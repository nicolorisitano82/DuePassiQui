import { useSyncExternalStore } from 'react'

/**
 * Blocco dell'app con PIN (come "blocco schermo" di Signal).
 *
 * Nasconde l'interfaccia: chi prende il telefono sbloccato non vede chat né profilo. NON cifra i
 * dati salvati nel browser ("Ricorda le chat"): chi ha accesso ai file del dispositivo li può
 * leggere comunque. Il PIN non esce mai dal dispositivo; si salva solo un hash lento (PBKDF2).
 */

const KEY = 'duepassiqui.lock'
const STORE_KEYS = ['duepassiqui.session', 'duepassiqui.shopSession']
const ITER = 210_000

export const LOCK_AFTER = [0, 60, 300] as const // secondi in background prima di richiedere il PIN
export const PIN_MIN = 4
export const PIN_MAX = 8

type Cfg = { salt: string; hash: string; after: number; fails?: number; until?: number }

const hex = (b: ArrayBuffer | Uint8Array) => Array.from(new Uint8Array(b as ArrayBuffer), (x) => x.toString(16).padStart(2, '0')).join('')
const fromHex = (h: string) => Uint8Array.from(h.match(/../g) ?? [], (x) => parseInt(x, 16))

function read(): Cfg | null {
  try {
    const c = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Cfg | null
    return c && typeof c.salt === 'string' && typeof c.hash === 'string' ? c : null
  } catch {
    return null
  }
}
function write(c: Cfg | null) {
  try {
    if (c) localStorage.setItem(KEY, JSON.stringify(c))
    else localStorage.removeItem(KEY)
  } catch {
    /* storage bloccato: il blocco resta in memoria */
  }
}

async function derive(pin: string, salt: Uint8Array): Promise<string> {
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits'])
  return hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: salt as BufferSource, iterations: ITER }, k, 256))
}

// --- stato (bloccato / sbloccato) ---

let locked = read() !== null
let hiddenAt = 0
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((f) => f())
const sub = (f: () => void) => (listeners.add(f), () => void listeners.delete(f))

/** Hook: l'app è bloccata adesso? */
export const useLocked = () => useSyncExternalStore(sub, () => locked)
export const isLocked = () => locked
export const hasPin = () => read() !== null
export const lockAfter = () => read()?.after ?? 0

export function lockNow() {
  if (!hasPin()) return
  locked = true
  emit()
}

if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') hiddenAt = Date.now()
    else if (hiddenAt && hasPin() && Date.now() - hiddenAt >= lockAfter() * 1000) lockNow()
  })
}

export const validPin = (p: string) => new RegExp(`^[0-9]{${PIN_MIN},${PIN_MAX}}$`).test(p)

export async function setPin(pin: string, after: number = 0): Promise<boolean> {
  if (!validPin(pin)) return false
  const salt = crypto.getRandomValues(new Uint8Array(16))
  write({ salt: hex(salt), hash: await derive(pin, salt), after })
  emit()
  return true
}

export function setLockAfter(after: number) {
  const c = read()
  if (c) write({ ...c, after })
}

/** Quanti secondi restano di attesa dopo troppi errori (0 = si può provare). */
export function waitLeft(): number {
  const u = read()?.until ?? 0
  return Math.max(0, Math.ceil((u - Date.now()) / 1000))
}

/** Verifica il PIN. Dopo 5 errori l'attesa cresce (30 s, 1 min, 2 min…). */
export async function checkPin(pin: string): Promise<boolean> {
  const c = read()
  if (!c) return true
  if (waitLeft() > 0) return false
  const ok = (await derive(pin, fromHex(c.salt))) === c.hash
  if (ok) {
    write({ ...c, fails: 0, until: 0 })
    locked = false
    emit()
    return true
  }
  const fails = (c.fails ?? 0) + 1
  const until = fails >= 5 ? Date.now() + Math.min(30 * 2 ** (fails - 5), 3600) * 1000 : 0
  write({ ...c, fails, until })
  return false
}

/** Toglie il blocco (serve il PIN attuale). */
export async function removePin(pin: string): Promise<boolean> {
  const c = read()
  if (!c) return true
  if ((await derive(pin, fromHex(c.salt))) !== c.hash) return false
  write(null)
  locked = false
  emit()
  return true
}

/** PIN dimenticato: si perde tutto (chiave, chat salvate, blocco) e si riparte da zero. */
export function wipeAll() {
  try {
    STORE_KEYS.forEach((k) => localStorage.removeItem(k))
  } catch {
    /* ignora */
  }
  write(null)
  location.reload()
}
