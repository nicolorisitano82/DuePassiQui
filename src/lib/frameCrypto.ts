/**
 * Cifratura dei fotogrammi audio/video (usata dal worker e, sui Chrome più vecchi, dalla pagina).
 *
 * AES-256-GCM con un IV casuale in coda al fotogramma. I primi byte restano in chiaro perché il
 * browser deve leggerli per impacchettare il fotogramma (VP8: 10 byte nei fotogrammi chiave, 3
 * negli altri; audio Opus: 1 byte); sono comunque autenticati (dati aggiuntivi di GCM).
 */
const IV = 12

type Frame = { data: ArrayBuffer; type?: string }

const clearBytes = (f: Frame) => (f.type === 'key' ? 10 : f.type ? 3 : 1)

export const importFrameKey = (raw: Uint8Array) => crypto.subtle.importKey('raw', new Uint8Array(raw), 'AES-GCM', false, ['encrypt', 'decrypt'])

export async function encryptFrame(f: Frame, key: CryptoKey): Promise<boolean> {
  const data = new Uint8Array(f.data)
  if (!data.length) return true
  const h = Math.min(clearBytes(f), data.length)
  const iv = crypto.getRandomValues(new Uint8Array(IV))
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: data.subarray(0, h) }, key, data.subarray(h)))
  const out = new Uint8Array(h + ct.length + IV)
  out.set(data.subarray(0, h))
  out.set(ct, h)
  out.set(iv, h + ct.length)
  f.data = out.buffer
  return true
}

/** false: fotogramma non cifrato con questa chiave (o alterato): si scarta. */
export async function decryptFrame(f: Frame, key: CryptoKey): Promise<boolean> {
  const data = new Uint8Array(f.data)
  if (!data.length) return true
  const h = clearBytes(f)
  if (data.length < h + 16 + IV) return false
  try {
    const plain = new Uint8Array(
      await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: data.subarray(data.length - IV), additionalData: data.subarray(0, h) },
        key,
        data.subarray(h, data.length - IV),
      ),
    )
    const out = new Uint8Array(h + plain.length)
    out.set(data.subarray(0, h))
    out.set(plain, h)
    f.data = out.buffer
    return true
  } catch {
    return false
  }
}

/**
 * Chiavi per connessione ("slot"): la trasformazione si monta prima dell'offerta, le chiavi arrivano
 * con la risposta. null: l'altra persona non sa cifrare, i fotogrammi passano com'erano (DTLS).
 */
export function keySlots() {
  type Slot = { mine: Promise<CryptoKey | null>; theirs: Promise<CryptoKey | null>; set(m?: Uint8Array, t?: Uint8Array): void }
  const map = new Map<string, Slot>()
  const slot = (id: string): Slot => {
    let s = map.get(id)
    if (!s) {
      let rm!: (k: CryptoKey | null) => void
      let rt!: (k: CryptoKey | null) => void
      const mine = new Promise<CryptoKey | null>((r) => (rm = r))
      const theirs = new Promise<CryptoKey | null>((r) => (rt = r))
      s = {
        mine,
        theirs,
        set(m, t) {
          if (m && t) {
            void importFrameKey(m).then(rm, () => rm(null))
            void importFrameKey(t).then(rt, () => rt(null))
          } else {
            rm(null)
            rt(null)
          }
        },
      }
      map.set(id, s)
    }
    return s
  }
  return {
    get: (id: string, op: 'enc' | 'dec') => (op === 'enc' ? slot(id).mine : slot(id).theirs),
    set: (id: string, m?: Uint8Array, t?: Uint8Array) => slot(id).set(m, t),
    drop: (id: string) => void map.delete(id),
  }
}

/** Flusso di fotogrammi → flusso cifrato/decifrato (i fotogrammi che non si aprono si scartano). */
export function frameTransform(op: 'enc' | 'dec', key: Promise<CryptoKey | null>) {
  return new TransformStream<Frame, Frame>({
    async transform(f, ctl) {
      const k = await key
      if (!k || (await (op === 'enc' ? encryptFrame(f, k) : decryptFrame(f, k)))) ctl.enqueue(f)
    },
  })
}
