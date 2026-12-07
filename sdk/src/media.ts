/**
 * File che il bot invia: immagini (JPEG, PNG, WebP, GIF) e PDF.
 *
 * Il file viene cifrato (AES-256-GCM, chiave casuale) e caricato su un server Blossom; chiave,
 * hash e link viaggiano nel messaggio cifrato, come fa l'app. Lo stesso file (es. il menu) si
 * carica una volta e si riusa per tutti i clienti per qualche ora.
 */
import { readFile } from 'node:fs/promises'
import { basename } from 'node:path'
import { finalizeEvent } from 'nostr-tools/pure'
import { createUploadAuth, encodeAuthorizationHeader } from 'nostr-tools/nipb7'
import { bytesToHex } from '@noble/hashes/utils.js'
import { GIF_MIME, IMAGE_MIME, maxBytesFor, PDF_MIME, type MediaMime } from '../../src/lib/protocol'

/** Un file: percorso sul disco, oppure i byte (con un nome facoltativo, per i PDF). */
export type FileSource = string | Uint8Array | { data: Uint8Array; name?: string }

export type LoadedFile = { bytes: Uint8Array; mime: MediaMime; name?: string }

export type BlobRef = { url: string; sha256: string; size: number; key: string; iv: string; mime: MediaMime }

/** Riconosce il formato dai primi byte (l'estensione non basta). */
export function sniffMime(b: Uint8Array): MediaMime | null {
  const s = (from: number, to: number) => String.fromCharCode(...b.subarray(from, to))
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return IMAGE_MIME
  if (b[0] === 0x89 && s(1, 4) === 'PNG') return 'image/png'
  if (s(0, 4) === 'RIFF' && s(8, 12) === 'WEBP') return 'image/webp'
  if (s(0, 4) === 'GIF8') return GIF_MIME
  if (s(0, 5) === '%PDF-') return PDF_MIME
  return null
}

export async function loadFile(src: FileSource): Promise<LoadedFile> {
  const { bytes, name } =
    typeof src === 'string'
      ? { bytes: new Uint8Array(await readFile(src)), name: basename(src) }
      : src instanceof Uint8Array
        ? { bytes: src, name: undefined }
        : { bytes: src.data, name: src.name }
  const mime = sniffMime(bytes)
  if (!mime) throw new Error('Formato non supportato: usa JPEG, PNG, WebP, GIF o PDF')
  if (bytes.byteLength + 16 > maxBytesFor(mime)) throw new Error(`File troppo grande (massimo ${Math.floor(maxBytesFor(mime) / 1_048_576)} MB)`)
  return { bytes, mime, ...(name ? { name } : {}) }
}

const b64 = (b: Uint8Array) => Buffer.from(b).toString('base64')
const sha256Hex = async (b: Uint8Array | ArrayBuffer) => bytesToHex(new Uint8Array(await crypto.subtle.digest('SHA-256', b)))

/** Quanto si riusa un file già caricato (i server Blossom non lo tengono per sempre). */
const REUSE_MS = 6 * 60 * 60_000

export class Uploader {
  private cache = new Map<string, { ref: Promise<BlobRef>; at: number }>()
  private servers: string[]
  private sk: () => Uint8Array

  constructor(servers: string[], sk: () => Uint8Array) {
    this.servers = servers
    this.sk = sk
  }

  /** Carica (o riusa) un file. */
  async upload(f: LoadedFile): Promise<BlobRef> {
    const id = `${f.mime}:${await sha256Hex(f.bytes)}`
    const hit = this.cache.get(id)
    if (hit && Date.now() - hit.at < REUSE_MS) return hit.ref
    const ref = this.put(f)
    this.cache.set(id, { ref, at: Date.now() })
    ref.catch(() => this.cache.delete(id))
    return ref
  }

  private async put(f: LoadedFile): Promise<BlobRef> {
    const keyBytes = crypto.getRandomValues(new Uint8Array(32))
    const iv = crypto.getRandomValues(new Uint8Array(12))
    const key = await crypto.subtle.importKey('raw', keyBytes, 'AES-GCM', false, ['encrypt'])
    const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, f.bytes))
    const sha256 = await sha256Hex(cipher)
    const sk = this.sk()
    const signer = async (draft: Parameters<typeof finalizeEvent>[0]) => finalizeEvent(draft, sk)
    const errors: string[] = []
    for (const server of [...this.servers].sort(() => Math.random() - 0.5)) {
      try {
        const auth = await createUploadAuth(signer, sha256, { expiration: Math.floor(Date.now() / 1000) + 300 })
        const res = await fetch(`${server}/upload`, {
          method: 'PUT',
          body: cipher,
          headers: {
            Authorization: encodeAuthorizationHeader(auth),
            'Content-Type': 'application/octet-stream',
            'X-SHA-256': sha256,
          },
          signal: AbortSignal.timeout(60_000),
        })
        if (!res.ok) throw new Error(`${res.status} ${res.headers.get('x-reason') ?? ''}`.trim())
        const desc = await res.json()
        if (desc.sha256 !== sha256 || typeof desc.url !== 'string') throw new Error('risposta non valida')
        return { url: desc.url, sha256, size: cipher.byteLength, key: b64(keyBytes), iv: b64(iv), mime: f.mime }
      } catch (e) {
        errors.push(`${new URL(server).host}: ${(e as Error).message}`)
      }
    }
    throw new Error(`Nessun server Blossom ha accettato il file (${errors.join('; ')})`)
  }
}
