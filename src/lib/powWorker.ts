/// <reference lib="webworker" />
import { minePow } from 'nostr-tools/nip13'
import type { UnsignedEvent } from 'nostr-tools/pure'

/**
 * Proof-of-work (NIP-13) fuori dal thread dell'interfaccia (vedi pow.ts).
 * Riceve { id, ev, bits }, risponde { id, ev } con il tag nonce e l'id calcolati.
 */
self.onmessage = (e: MessageEvent<{ id: number; ev: UnsignedEvent; bits: number }>) => {
  const { id, ev, bits } = e.data
  ;(self as unknown as Worker).postMessage({ id, ev: minePow(ev, bits) })
}
