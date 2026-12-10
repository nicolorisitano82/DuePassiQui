import { useSyncExternalStore } from 'react'

/**
 * "Mostra quando sono online": reciproco, come nelle app di messaggi. Spento, non mandi il
 * segnale e non vedi quello degli altri. Viaggia nel profilo salvato.
 */
const KEY = 'duepassiqui.online'
/** Senza segnali da così tanto, l'altra persona non è più online. */
export const ONLINE_MS = 150_000
/** Ogni quanto si manda il segnale alle chat attive (solo con l'app in primo piano). */
export const HEARTBEAT_MS = 60_000

const subs = new Set<() => void>()
let cache = read()
function read() {
  try {
    return localStorage.getItem(KEY) !== '0'
  } catch {
    return true
  }
}

export const showOnline = () => cache

export function setShowOnline(on: boolean) {
  cache = on
  try {
    localStorage.setItem(KEY, on ? '1' : '0')
  } catch {
    /* modalità privata */
  }
  subs.forEach((f) => f())
}

/** Avvisa quando cambia (la sessione manda subito il segnale giusto). */
export const subscribeShowOnline = (f: () => void) => (subs.add(f), () => void subs.delete(f))

export function useShowOnline() {
  return useSyncExternalStore(subscribeShowOnline, showOnline)
}
