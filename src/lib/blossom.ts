import { finalizeEvent } from 'nostr-tools/pure'
import { createDeleteAuth, createUploadAuth, encodeAuthorizationHeader } from 'nostr-tools/nipb7'
import { BLOSSOM_SERVERS } from './config'
import { isAudioMime, isVideoMime, maxBytesFor, PDF_MIME, type MediaMime } from './protocol'
import { probeVideo } from './video'
import { tr } from '../i18n'

/**
 * Foto e video cifrati su server Blossom.
 *
 * Il telefono cifra la foto (AES-256-GCM, chiave casuale) e carica solo il dato cifrato.
 * Chiave, IV, hash e link viaggiano nel messaggio privato NIP-17.
 * Il server vede byte casuali; l'altra persona non vede mai il tuo IP.
 */

const b64 = (b: Uint8Array) => btoa(String.fromCharCode(...b))
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0))

async function sha256Hex(data: ArrayBuffer): Promise<string> {
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', data))
  return Array.from(h, (b) => b.toString(16).padStart(2, '0')).join('')
}

export type BlobRef = {
  url: string
  sha256: string // del dato cifrato
  size: number // del dato cifrato
  key: string // base64, AES-256
  iv: string // base64, 12 byte
  mime: MediaMime
}

export type Uploaded = BlobRef & { server: string }

/** Cifra e carica sul primo server disponibile (ordine casuale per distribuire il carico). */
export async function uploadEncrypted(plain: Blob, sk: Uint8Array): Promise<Uploaded> {
  const keyBytes = crypto.getRandomValues(new Uint8Array(32))
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const key = await crypto.subtle.importKey('raw', keyBytes, 'AES-GCM', false, ['encrypt'])
  const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, await plain.arrayBuffer())
  const sha256 = await sha256Hex(cipher)
  const signer = async (draft: Parameters<typeof finalizeEvent>[0]) => finalizeEvent(draft, sk)
  const exp = Math.floor(Date.now() / 1000) + 300

  const servers = [...BLOSSOM_SERVERS].sort(() => Math.random() - 0.5)
  const errors: string[] = []
  for (const server of servers) {
    try {
      const auth = await createUploadAuth(signer, sha256, { expiration: exp })
      const res = await fetch(server + '/upload', {
        method: 'PUT',
        body: cipher,
        headers: {
          Authorization: encodeAuthorizationHeader(auth),
          'Content-Type': 'application/octet-stream',
          'X-SHA-256': sha256,
        },
        signal: AbortSignal.timeout(plain.size > 5_000_000 ? 300_000 : 30_000),
      })
      if (!res.ok) throw new Error(`${res.status} ${res.headers.get('x-reason') ?? ''}`)
      const desc = await res.json()
      if (desc.sha256 !== sha256 || typeof desc.url !== 'string') throw new Error('risposta non valida')
      return { server, url: desc.url, sha256, size: cipher.byteLength, key: b64(keyBytes), iv: b64(iv), mime: plain.type as MediaMime }
    } catch (e) {
      errors.push(`${new URL(server).host}: ${(e as Error).message}`)
    }
  }
  throw new Error(tr().err.noMediaServer + ' (' + errors.join('; ') + ')')
}

/** Cancella il file dal server (a trasferimento confermato, a timeout o a fine sessione). */
export async function deleteUploaded(u: Uploaded, sk: Uint8Array): Promise<void> {
  const signer = async (draft: Parameters<typeof finalizeEvent>[0]) => finalizeEvent(draft, sk)
  const auth = await createDeleteAuth(signer, u.sha256, { expiration: Math.floor(Date.now() / 1000) + 300 })
  await fetch(`${u.server}/${u.sha256}`, {
    method: 'DELETE',
    headers: { Authorization: encodeAuthorizationHeader(auth) },
    signal: AbortSignal.timeout(10_000),
    keepalive: true,
  })
}

/** Accetta solo link verso i server noti: un URL arbitrario rivelerebbe il tuo IP a chi lo controlla. */
export function isAllowedBlobUrl(url: string): boolean {
  try {
    const u = new URL(url)
    // In sviluppo anche http (server Blossom locale); nel sito compilato solo https.
    const okProto = u.protocol === 'https:' || (import.meta.env.DEV && u.protocol === 'http:')
    return okProto && BLOSSOM_SERVERS.some((s) => new URL(s).host === u.host)
  } catch {
    return false
  }
}

/** Scarica con limite di dimensione, verifica l'hash, decifra e controlla che il contenuto sia valido. */
export async function downloadDecrypt(ref: BlobRef, onProgress?: (fraction: number) => void): Promise<Blob> {
  if (!isAllowedBlobUrl(ref.url)) throw new Error(tr().err.linkNotAllowed)
  if (ref.size <= 0 || ref.size > maxBytesFor(ref.mime)) throw new Error(tr().err.fileTooBig)
  const video = isVideoMime(ref.mime)
  const res = await fetch(ref.url, {
    signal: AbortSignal.timeout(video ? 300_000 : 60_000),
    referrerPolicy: 'no-referrer',
    credentials: 'omit',
  })
  if (!res.ok || !res.body) throw new Error(tr().err.download(res.status))

  // Lettura a blocchi con limite: non ci si fida del Content-Length.
  const reader = res.body.getReader()
  const buf = new Uint8Array(ref.size)
  let got = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    if (got + value.byteLength > ref.size) {
      await reader.cancel()
      throw new Error(tr().err.oversize)
    }
    buf.set(value, got)
    got += value.byteLength
    onProgress?.(got / ref.size)
  }
  if (got !== ref.size) throw new Error(tr().err.incomplete)
  if ((await sha256Hex(buf.buffer)) !== ref.sha256) throw new Error(tr().err.tampered)

  const key = await crypto.subtle.importKey('raw', unb64(ref.key), 'AES-GCM', false, ['decrypt'])
  let plain: ArrayBuffer
  try {
    plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(ref.iv) }, key, buf)
  } catch {
    throw new Error(tr().err.undecryptable)
  }
  const blob = new Blob([plain], { type: ref.mime })
  if (ref.mime === PDF_MIME) {
    // Documento: deve iniziare come un PDF. Lo apre il visualizzatore del browser, isolato.
    if (String.fromCharCode(...new Uint8Array(plain.slice(0, 5))) !== '%PDF-') throw new Error(tr().err.notPdf)
  } else if (video) {
    await probeVideo(blob) // lancia se non è un video leggibile
  } else if (isAudioMime(ref.mime)) {
    // Vocale: lo legge l'elemento <audio>; i primi byte devono essere di un contenitore audio noto.
    const head = new Uint8Array(plain.slice(0, 12))
    const webm = head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3
    const mp4 = String.fromCharCode(...head.slice(4, 8)) === 'ftyp'
    const ogg = String.fromCharCode(...head.slice(0, 4)) === 'OggS'
    if (!webm && !mp4 && !ogg) throw new Error(tr().err.notAudio)
  } else {
    try {
      ;(await createImageBitmap(blob)).close()
    } catch {
      throw new Error(tr().err.notImage)
    }
  }
  return blob
}
