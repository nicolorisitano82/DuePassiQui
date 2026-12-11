import { useSyncExternalStore } from 'react'

/**
 * Contatti: persone che ti hanno lasciato il loro biglietto in una chat e che hai salvato.
 * La chiave è la loro chiave profilo (quella del profilo salvato), mai quella di sessione.
 * L'elenco viaggia nel profilo salvato (vault.ts); i messaggi no, restano sul dispositivo.
 */
/** k: chiave ML-KEM del contatto (base64), per scrivergli con lo strato post-quantistico. */
export type Contact = { n: string; at: number; k?: string }

const KEY = 'duepassiqui.contacts'
const MAX = 300
const isKey = (k: string) => /^[0-9a-f]{64}$/.test(k)

let cache: Record<string, Contact> = load()
const subs = new Set<() => void>()

function load(): Record<string, Contact> {
  try {
    const x = JSON.parse(localStorage.getItem(KEY) ?? '{}')
    if (!x || typeof x !== 'object' || Array.isArray(x)) return {}
    const out: Record<string, Contact> = {}
    for (const [k, v] of Object.entries(x as Record<string, Contact>)) {
      if (isKey(k) && v && typeof v.n === 'string' && typeof v.at === 'number') out[k] = { n: v.n, at: v.at, ...(typeof v.k === 'string' ? { k: v.k } : {}) }
    }
    return out
  } catch {
    return {}
  }
}

function save(next: Record<string, Contact>) {
  cache = next
  try {
    localStorage.setItem(KEY, JSON.stringify(next))
  } catch {
    /* spazio pieno o modalità privata */
  }
  for (const f of subs) f()
}

export const getContacts = () => cache
export const getContact = (pk: string): Contact | undefined => cache[pk]
export const isContact = (pk: string) => !!cache[pk]

/** Salva (o aggiorna il nome) / toglie un contatto. */
export function setContact(pk: string, on: { n: string; k?: string } | null) {
  if (!isKey(pk)) return
  const next = { ...cache }
  if (!on) delete next[pk]
  else {
    const k = on.k ?? cache[pk]?.k
    next[pk] = { n: on.n, at: cache[pk]?.at ?? Date.now(), ...(k ? { k } : {}) }
    const extra = Object.keys(next).length - MAX
    if (extra > 0) for (const [k] of Object.entries(next).sort((a, b) => a[1].at - b[1].at).slice(0, extra)) delete next[k]
  }
  save(next)
}

export function useContacts(): Record<string, Contact> {
  return useSyncExternalStore(
    (f) => {
      subs.add(f)
      return () => subs.delete(f)
    },
    () => cache,
  )
}

// Il profilo salvato può riscrivere l'elenco (ripristino, versione di un altro dispositivo).
window.addEventListener('storage', (e) => {
  if (e.key === KEY) save(load())
})
/** Da chiamare dopo che il profilo salvato ha riscritto localStorage in questa scheda. */
export const reloadContacts = () => save(load())

// ---------- buste già lette (solo su questo dispositivo) ----------

/**
 * I relay riconsegnano i messaggi dei contatti a ogni attivazione: gli id già letti si ricordano
 * qui, così un messaggio non ricompare due volte.
 */
const SEEN_KEY = 'duepassiqui.cseen'
const SEEN_MAX = 1_000
const seen: string[] = (() => {
  try {
    const x = JSON.parse(localStorage.getItem(SEEN_KEY) ?? '[]')
    return Array.isArray(x) ? x.filter((v): v is string => typeof v === 'string') : []
  } catch {
    return []
  }
})()
const seenSet = new Set(seen)

export const contactSeen = (id: string) => seenSet.has(id)
export function markContactSeen(id: string) {
  if (seenSet.has(id)) return
  seenSet.add(id)
  seen.push(id)
  if (seen.length > SEEN_MAX) for (const x of seen.splice(0, seen.length - SEEN_MAX)) seenSet.delete(x)
  try {
    localStorage.setItem(SEEN_KEY, JSON.stringify(seen))
  } catch {
    /* pazienza: al massimo un doppione */
  }
}
