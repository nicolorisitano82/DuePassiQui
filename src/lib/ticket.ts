import { sha256 } from '@noble/hashes/sha2.js'
import { utf8ToBytes } from '@noble/hashes/utils.js'

/**
 * Biglietto d'ingresso di un'identità: un numero `nonce` tale che sha256(chiave + ':' + nonce)
 * inizi con almeno TICKET_BITS bit a zero. Trovarlo costa qualche secondo di calcolo al telefono
 * (una volta per identità); verificarlo costa un solo hash. Non impedisce di creare identità
 * nuove, ma rende lento crearne tante in serie per tornare dopo un blocco.
 */
export const TICKET_BITS = 18

export function ticketBits(pk: string, nonce: string): number {
  const h = sha256(utf8ToBytes(`${pk}:${nonce}`))
  let bits = 0
  for (const b of h) {
    if (b === 0) {
      bits += 8
      continue
    }
    bits += Math.clz32(b) - 24
    break
  }
  return bits
}

export const validTicket = (pk: string, nonce: unknown): boolean =>
  typeof nonce === 'string' && nonce.length > 0 && nonce.length <= 24 && ticketBits(pk, nonce) >= TICKET_BITS

/** Calcola il biglietto in un Web Worker (senza bloccare l'interfaccia). */
export function mineTicket(pk: string, bits = TICKET_BITS): Promise<string> {
  return new Promise((resolve, reject) => {
    let w: Worker
    try {
      w = new Worker(new URL('./ticketWorker.ts', import.meta.url), { type: 'module' })
    } catch (e) {
      return reject(e)
    }
    w.onmessage = (e: MessageEvent<{ nonce: string }>) => {
      w.terminate()
      resolve(e.data.nonce)
    }
    w.onerror = (e) => {
      w.terminate()
      reject(new Error(e.message))
    }
    w.postMessage({ pk, bits })
  })
}
