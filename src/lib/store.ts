import { tr } from '../i18n'
import type { Uploaded } from './blossom'
import type { ContentPayload } from './protocol'
import type { Conv, Msg } from './session'

/**
 * Persistenza minima nel browser (localStorage), per non perdere le chat chiudendo il browser.
 *
 * Si salva la chiave temporanea: senza, i messaggi arrivati nel frattempo (cifrati per quella
 * chiave) non sarebbero leggibili e le chat non potrebbero continuare. Tutto viene cancellato
 * con "Disattiva" o disattivando "Ricorda le chat" nel profilo.
 *
 * Non si salvano foto e video: gli URL in memoria non sopravvivono alla chiusura e i contenuti
 * a tempo non devono sopravvivere per principio.
 */

const PERSON_KEY = 'duepassiqui.session'
/** Le chat della modalità attività si salvano a parte: non si mescolano mai con quelle personali. */
const SHOP_KEY = 'duepassiqui.shopSession'
let KEY = PERSON_KEY

/** Quale archivio usare: personale o dell'attività (si sceglie all'attivazione). */
export function selectStore(shop: boolean) {
  KEY = shop ? SHOP_KEY : PERSON_KEY
}
const VERSION = 1

/** Oltre questo tempo dall'ultimo salvataggio la sessione non viene ripresa. */
export const SAVED_MAX_AGE_MS = 7 * 24 * 3600_000

/** Quanti id già visti conservare (per scartare i doppioni rileggendo i relay). */
const MAX_SEEN = 5000

export type SavedUpload = { mid: string; pubkey: string; up: Uploaded; expiresAt: number }
export type SavedOutgoing = { mid: string; pubkey: string; payload: ContentPayload }
export type SavedGroupOutgoing = { mid: string; gid: string; payload: ContentPayload; pending: string[] }

export type Saved = {
  v: number
  savedAt: number
  sk: string // hex
  convs: Record<string, Conv>
  blocked: string[]
  seen: string[]
  outbox: SavedOutgoing[]
  goutbox: SavedGroupOutgoing[]
  uploads: SavedUpload[]
  /** Biglietto d'ingresso della chiave: alla ripresa l'annuncio è valido da subito. */
  ticket?: string
}

const toHex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('')
export const fromHex = (h: string) => Uint8Array.from(h.match(/../g) ?? [], (x) => parseInt(x, 16))

/** Messaggi pronti per il salvataggio: niente URL in memoria, niente contenuti a tempo. */
function storableMsg(m: Msg): Msg {
  if (m.kind !== 'media') return m
  const c = tr().common
  const what = m.media === 'video' ? c.video : m.media === 'pdf' ? c.pdf : c.photo
  if (m.ttl) {
    // Un contenuto a tempo non aperto non si potrà più aprire: lo si dichiara chiuso.
    return { ...m, url: undefined, viewingUntil: undefined, opened: m.from === 'them' ? true : m.opened, progress: undefined }
  }
  const keepInline = m.url?.startsWith('data:image/jpeg;base64,') // foto piccole arrivate via relay
  if (keepInline) return m
  return {
    ...m,
    url: undefined,
    progress: undefined,
    state: m.state === 'ready' ? 'failed' : m.state === 'loading' ? 'failed' : m.state,
    note: m.state === 'ready' ? tr().err.notKept(what) : (m.note ?? tr().err.notCompleted(what)),
  }
}

export function saveSession(data: {
  sk: Uint8Array
  convs: Record<string, Conv>
  blocked: string[]
  seen: Set<string>
  outbox: SavedOutgoing[]
  goutbox: SavedGroupOutgoing[]
  uploads: SavedUpload[]
  ticket?: string
}) {
  const convs = Object.fromEntries(
    Object.entries(data.convs).map(([pk, c]) => [pk, { ...c, messages: c.messages.map(storableMsg) }]),
  )
  const saved: Saved = {
    v: VERSION,
    savedAt: Date.now(),
    sk: toHex(data.sk),
    convs,
    blocked: data.blocked,
    seen: [...data.seen].slice(-MAX_SEEN),
    outbox: data.outbox,
    goutbox: data.goutbox,
    uploads: data.uploads,
    ...(data.ticket ? { ticket: data.ticket } : {}),
  }
  try {
    localStorage.setItem(KEY, JSON.stringify(saved))
  } catch {
    /* spazio esaurito o storage bloccato: si continua senza persistenza */
  }
}

export function loadSession(key = KEY): Saved | null {
  try {
    const raw = localStorage.getItem(key)
    if (!raw) return null
    const s = JSON.parse(raw) as Saved
    if (s?.v !== VERSION || typeof s.sk !== 'string' || !/^[0-9a-f]{64}$/.test(s.sk)) return null
    // Le chat dell'attività non scadono: il negozio può restare chiuso per le ferie.
    if (key === PERSON_KEY && Date.now() - s.savedAt > SAVED_MAX_AGE_MS) {
      localStorage.removeItem(key)
      return null
    }
    return {
      ...s,
      convs: s.convs ?? {},
      blocked: s.blocked ?? [],
      seen: s.seen ?? [],
      outbox: s.outbox ?? [],
      goutbox: s.goutbox ?? [],
      uploads: s.uploads ?? [],
    }
  } catch {
    return null
  }
}

export function clearSession() {
  try {
    localStorage.removeItem(KEY)
  } catch {
    /* ignora */
  }
}

/** Numero di chat salvate (per la schermata iniziale), senza caricare tutto lo stato. */
export function savedChatCount(): number {
  const s = loadSession(PERSON_KEY)
  return s ? Object.keys(s.convs).length : 0
}
