import { MAX_VIDEO_BYTES, MAX_VIDEO_SECONDS } from './config'
import { isVideoMime } from './protocol'

/**
 * Video da inviare: controlli e rimozione dei metadati.
 *
 * I video del telefono contengono spesso la posizione GPS (iPhone: moov/meta,
 * com.apple.quicktime.location.ISO6709; Android: moov/udta ©xyz) e la data di ripresa.
 * Ricodificare un video nel browser è lento e pesante, quindi si interviene sul contenitore
 * MP4/QuickTime: ogni box `udta`, `meta` e `uuid` viene trasformato in un box `free` della stessa
 * lunghezza con contenuto azzerato. Nessun byte si sposta, quindi gli offset dei campioni
 * (stco/co64) restano validi e il video si riproduce come prima.
 * Vengono azzerate anche le date di creazione e modifica (mvhd, tkhd, mdhd).
 */

const CONTAINERS = new Set(['moov', 'trak', 'mdia', 'minf', 'stbl', 'edts', 'dinf', 'mvex', 'moof', 'traf'])
const STRIP = new Set(['udta', 'meta', 'uuid']) // uuid: spesso XMP con GPS (Sony, GoPro, …)
const DATED = new Set(['mvhd', 'tkhd', 'mdhd'])

const typeAt = (b: Uint8Array, o: number) => String.fromCharCode(b[o], b[o + 1], b[o + 2], b[o + 3])

function walk(b: Uint8Array, dv: DataView, start: number, end: number, depth: number): number {
  let stripped = 0
  let o = start
  while (o + 8 <= end) {
    let size = dv.getUint32(o)
    const type = typeAt(b, o + 4)
    let header = 8
    if (size === 1) {
      if (o + 16 > end) throw new Error('box troncato')
      const big = dv.getBigUint64(o + 8)
      if (big > BigInt(end - o)) throw new Error('box troppo grande')
      size = Number(big)
      header = 16
    } else if (size === 0) {
      size = end - o // fino alla fine del file
    }
    if (size < header || o + size > end) throw new Error(`box ${type} non valido`)

    if (STRIP.has(type)) {
      b.set([0x66, 0x72, 0x65, 0x65], o + 4) // 'free'
      b.fill(0, o + header, o + size)
      stripped++
    } else if (DATED.has(type) && size >= header + 12) {
      const version = b[o + header]
      const len = version === 1 ? 16 : 8 // creation + modification time
      if (size >= header + 4 + len) b.fill(0, o + header + 4, o + header + 4 + len)
    } else if (CONTAINERS.has(type) && depth < 8) {
      stripped += walk(b, dv, o + header, o + size, depth + 1)
    }
    o += size
  }
  return stripped
}

/** Rimuove i metadati da un MP4/MOV. Lancia un errore se il file non è un contenitore valido. */
export function stripMp4Metadata(input: ArrayBuffer): ArrayBuffer {
  const b = new Uint8Array(input.slice(0))
  const dv = new DataView(b.buffer)
  if (b.length < 16 || typeAt(b, 4) !== 'ftyp') throw new Error('Non è un video MP4/MOV valido.')
  let hasMoov = false
  for (let o = 0; o + 8 <= b.length; ) {
    const size = dv.getUint32(o)
    if (typeAt(b, o + 4) === 'moov') hasMoov = true
    if (size === 0) break
    o += size === 1 ? Number(dv.getBigUint64(o + 8)) : size
    if (size < 8 && size !== 1) throw new Error('Video danneggiato.')
  }
  if (!hasMoov) throw new Error('Video incompleto (manca moov).')
  walk(b, dv, 0, b.length, 0)
  return b.buffer
}

/** Durata e validità del video, lette dal browser. */
export function probeVideo(blob: Blob, timeoutMs = 10_000): Promise<{ duration: number }> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob)
    const v = document.createElement('video')
    const done = (fn: () => void) => {
      clearTimeout(timer)
      v.removeAttribute('src')
      v.load()
      URL.revokeObjectURL(url)
      fn()
    }
    const timer = setTimeout(() => done(() => reject(new Error('Video non leggibile.'))), timeoutMs)
    v.preload = 'metadata'
    v.muted = true
    v.onloadedmetadata = () => {
      const d = v.duration
      done(() => (Number.isFinite(d) && d > 0 ? resolve({ duration: d }) : reject(new Error('Durata del video non valida.'))))
    }
    v.onerror = () => done(() => reject(new Error('Formato video non supportato da questo browser.')))
    v.src = url
  })
}

/** Prepara un video scelto dall'utente: tipo, dimensione, durata, metadati. */
export async function prepareVideo(file: File): Promise<Blob> {
  const mime = file.type || 'video/mp4'
  if (!isVideoMime(mime)) throw new Error('Formato video non supportato (usa MP4, MOV o WebM).')
  if (file.size > MAX_VIDEO_BYTES) {
    throw new Error(`Video troppo grande (${Math.round(file.size / 1048576)} MB, massimo ${MAX_VIDEO_BYTES / 1048576} MB).`)
  }
  const { duration } = await probeVideo(file)
  if (duration > MAX_VIDEO_SECONDS + 0.5) {
    throw new Error(`Video troppo lungo (${Math.round(duration)} s, massimo ${MAX_VIDEO_SECONDS} s).`)
  }
  if (mime === 'video/webm') return file // WebM registrati dal browser non portano posizione
  return new Blob([stripMp4Metadata(await file.arrayBuffer())], { type: mime })
}
