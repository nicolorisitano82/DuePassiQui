/// <reference lib="webworker" />
import { ticketBits } from './ticket'

/**
 * Calcolo del biglietto d'ingresso fuori dal thread dell'interfaccia (vedi ticket.ts).
 * Riceve { pk, bits }, risponde { nonce }.
 */
self.onmessage = (e: MessageEvent<{ pk: string; bits: number }>) => {
  const { pk, bits } = e.data
  const prefix = crypto.getRandomValues(new Uint32Array(1))[0].toString(36)
  for (let i = 0; ; i++) {
    const nonce = `${prefix}.${i.toString(36)}`
    if (ticketBits(pk, nonce) >= bits) {
      ;(self as unknown as Worker).postMessage({ nonce })
      return
    }
  }
}
