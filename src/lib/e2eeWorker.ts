/// <reference lib="webworker" />
import { frameTransform, keySlots } from './frameCrypto'

type Opts = { op: 'enc' | 'dec'; slot: string }
type RtcTransformEvent = Event & { transformer: { readable: ReadableStream; writable: WritableStream; options: Opts } }

const slots = keySlots()
// Chiavi della chiamata: arrivano dopo (con la risposta), i fotogrammi aspettano.
self.addEventListener('message', (e: MessageEvent<{ slot: string; mine?: Uint8Array; theirs?: Uint8Array } | { drop: string }>) => {
  if ('drop' in e.data) slots.drop(e.data.drop)
  else slots.set(e.data.slot, e.data.mine, e.data.theirs)
})
// Chiamate: i fotogrammi passano di qui prima di andare in rete (e appena arrivati).
self.addEventListener('rtctransform', (e) => {
  const t = (e as RtcTransformEvent).transformer
  t.readable.pipeThrough(frameTransform(t.options.op, slots.get(t.options.slot, t.options.op))).pipeTo(t.writable).catch(() => {})
})
