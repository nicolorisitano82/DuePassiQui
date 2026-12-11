import { frameTransform, keySlots } from './frameCrypto'
import { b64, unb64 } from './secret'

/**
 * Chiamate: cifratura dei fotogrammi sopra quella di WebRTC (DTLS-SRTP, a curve ellittiche, che
 * un computer quantistico potrebbe un giorno rompere su traffico registrato oggi).
 *
 * Ognuno sceglie una chiave casuale per ciò che manda e la passa nell'offerta o nella risposta della
 * chiamata, che viaggiano nella chat con lo strato post-quantistico. Solo se entrambi i browser
 * sanno farlo (RTCRtpScriptTransform, o i flussi codificati dei Chrome meno recenti); altrimenti i
 * fotogrammi passano com'erano. Il video si fissa su VP8, che il browser impacchetta senza leggere
 * il contenuto del fotogramma.
 *
 * Chrome applica la trasformazione solo se è montata prima della descrizione locale: la si monta
 * subito (MediaCrypt) e le chiavi arrivano dopo, con la risposta; i fotogrammi le aspettano.
 */

type LegacySide = { createEncodedStreams(): { readable: ReadableStream; writable: WritableStream } }
type ScriptTransformCtor = new (worker: Worker, options: unknown) => unknown

const ScriptTransform = (globalThis as unknown as { RTCRtpScriptTransform?: ScriptTransformCtor }).RTCRtpScriptTransform
const legacy = !ScriptTransform && typeof RTCRtpSender !== 'undefined' && 'createEncodedStreams' in RTCRtpSender.prototype

/** Questo browser sa cifrare i fotogrammi delle chiamate. */
export const mediaE2ee = () => !!ScriptTransform || legacy

/** Da aggiungere alla configurazione di ogni RTCPeerConnection delle chiamate (solo i Chrome meno recenti lo chiedono). */
export const e2eeConfig = (): RTCConfiguration => (legacy ? ({ encodedInsertableStreams: true } as RTCConfiguration) : {})

/** Chiave per ciò che mando (da mettere nell'offerta/risposta), o undefined se il browser non sa cifrare. */
export const newMediaKey = (): string | undefined => (mediaE2ee() ? b64(crypto.getRandomValues(new Uint8Array(32))) : undefined)

let worker: Worker | null = null
const getWorker = () => (worker ??= new Worker(new URL('./e2eeWorker.ts', import.meta.url), { type: 'module' }))
const localSlots = keySlots() // Chrome meno recenti: si cifra nella pagina

let n = 0

/** Cifratura dei fotogrammi di una connessione. Montarla prima di creare l'offerta o la risposta. */
export class MediaCrypt {
  private readonly slot = `s${++n}`
  private readonly done = new WeakSet<object>()
  private readonly on = mediaE2ee()
  private readonly pc: RTCPeerConnection

  constructor(pc: RTCPeerConnection) {
    this.pc = pc
    this.attach()
  }

  /** Monta la trasformazione su mittenti e ricevitori presenti (richiamare se se ne aggiungono). */
  attach() {
    if (!this.on) return
    for (const t of this.pc.getTransceivers()) {
      this.side(t.sender, 'enc')
      this.side(t.receiver, 'dec')
    }
  }

  private side(x: RTCRtpSender | RTCRtpReceiver, op: 'enc' | 'dec') {
    if (this.done.has(x)) return
    this.done.add(x)
    if (ScriptTransform) {
      ;(x as unknown as { transform: unknown }).transform = new ScriptTransform(getWorker(), { op, slot: this.slot })
      return
    }
    const { readable, writable } = (x as unknown as LegacySide).createEncodedStreams()
    readable.pipeThrough(frameTransform(op, localSlots.get(this.slot, op))).pipeTo(writable).catch(() => {})
  }

  /**
   * Chiavi: la mia (ciò che mando) e quella dell'altra persona. Se ne manca una, i fotogrammi
   * passano senza questa cifratura. `theirs` per chi solo ascolta, `mine` per chi solo trasmette:
   * si passa la stessa chiave da entrambe le parti.
   */
  setKeys(mine?: string, theirs?: string) {
    if (!this.on) return
    const m = mine ? unb64(mine) : undefined
    const t = theirs ? unb64(theirs) : undefined
    if (ScriptTransform) getWorker().postMessage({ slot: this.slot, mine: m, theirs: t })
    else localSlots.set(this.slot, m, t)
  }

  close() {
    if (!this.on) return
    if (ScriptTransform) worker?.postMessage({ drop: this.slot })
    else localSlots.drop(this.slot)
  }
}

/** Video solo VP8 (più i codec di ritrasmissione e correzione): il browser non ne legge il contenuto. */
export function preferVp8(pc: RTCPeerConnection) {
  const caps = typeof RTCRtpReceiver !== 'undefined' ? RTCRtpReceiver.getCapabilities?.('video') : null
  if (!caps) return
  const codecs = caps.codecs.filter((c) => /^video\/(vp8|rtx|red|ulpfec|flexfec)/i.test(c.mimeType))
  if (!codecs.some((c) => /vp8/i.test(c.mimeType))) return
  for (const t of pc.getTransceivers()) {
    if (t.receiver.track.kind !== 'video') continue
    try {
      t.setCodecPreferences(codecs)
    } catch {
      /* browser che non lo permette: si resta sui suoi codec */
    }
  }
}

