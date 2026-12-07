import { minePow } from 'nostr-tools/nip13'
import type { UnsignedEvent } from 'nostr-tools/pure'

/**
 * Proof-of-work (NIP-13) in un Web Worker.
 *
 * Calcolato sul thread dell'interfaccia, a 16 bit costa in media più di 100 ms su un Mac e a
 * volte un paio di secondi (è questione di fortuna): al telefono l'app restava ferma. Il worker
 * è uno solo e riusato; se non si può creare (o va in errore) si ripiega sul calcolo diretto.
 */
type Mined = UnsignedEvent & { id: string }
type Pending = { resolve: (ev: Mined) => void; ev: UnsignedEvent; bits: number }

let worker: Worker | null | undefined // undefined: non ancora creato; null: non disponibile
let seq = 0
const pending = new Map<number, Pending>()

const mineHere = (ev: UnsignedEvent, bits: number) => minePow(ev, bits) as Mined

/** Il worker non c'è più: quello che aspettava si calcola qui. */
function fallBack() {
  worker?.terminate()
  worker = null
  const left = [...pending.values()]
  pending.clear()
  for (const p of left) p.resolve(mineHere(p.ev, p.bits))
}

function getWorker(): Worker | null {
  if (worker !== undefined) return worker
  try {
    worker = new Worker(new URL('./powWorker.ts', import.meta.url), { type: 'module' })
  } catch {
    return (worker = null)
  }
  worker.onmessage = (e: MessageEvent<{ id: number; ev: Mined }>) => {
    const p = pending.get(e.data.id)
    pending.delete(e.data.id)
    p?.resolve(e.data.ev)
  }
  worker.onerror = (e) => {
    console.warn('[DuePassiQui] proof-of-work nel worker non disponibile', e.message)
    e.preventDefault()
    fallBack()
  }
  return worker
}

/** Calcola il proof-of-work senza bloccare l'interfaccia. */
export function mine(ev: UnsignedEvent, bits: number): Promise<Mined> {
  const w = getWorker()
  if (!w) return Promise.resolve(mineHere(ev, bits))
  return new Promise((resolve) => {
    const id = ++seq
    pending.set(id, { resolve, ev: { ...ev, tags: ev.tags.map((t) => [...t]) }, bits })
    try {
      w.postMessage({ id, ev, bits })
    } catch {
      fallBack()
    }
  })
}

/** Calcolo immediato, per la chiusura della pagina (il browser non aspetta il worker). */
export const mineNow = mineHere
