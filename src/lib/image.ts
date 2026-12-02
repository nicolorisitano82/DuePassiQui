import { PHOTO_MAX_SIDE, PHOTO_QUALITY, MAX_PHOTO_B64, MAX_IMAGE_BYTES } from './config'
import { tr } from '../i18n'

/**
 * Foto da inviare: lato lungo max 2048 px, JPEG di buona qualità.
 * Il ridisegno sul canvas elimina i metadati EXIF (incluso il GPS della foto).
 */
export async function preparePhoto(file: Blob): Promise<Blob> {
  const bitmap = await createImageBitmap(file)
  try {
    const scale = Math.min(1, PHOTO_MAX_SIDE / Math.max(bitmap.width, bitmap.height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(bitmap.width * scale)
    canvas.height = Math.round(bitmap.height * scale)
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error(tr().err.canvas)
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/jpeg', PHOTO_QUALITY))
    if (!blob) throw new Error(tr().err.photoConvert)
    return blob
  } finally {
    bitmap.close()
  }
}

/**
 * Versione piccola per l'invio via relay: ricomprime finché sta nel limite.
 * Ritorna un data URL JPEG.
 */
export async function compressPhoto(file: Blob): Promise<string> {
  const bitmap = await createImageBitmap(file)
  try {
    const sizes = [480, 400, 320, 256, 200]
    const qualities = [0.6, 0.5, 0.4, 0.3]
    for (const max of sizes) {
      const scale = Math.min(1, max / Math.max(bitmap.width, bitmap.height))
      const w = Math.round(bitmap.width * scale)
      const h = Math.round(bitmap.height * scale)
      const canvas = document.createElement('canvas')
      canvas.width = w
      canvas.height = h
      const ctx = canvas.getContext('2d')
      if (!ctx) throw new Error(tr().err.canvas)
      ctx.drawImage(bitmap, 0, 0, w, h)
      for (const q of qualities) {
        const url = canvas.toDataURL('image/jpeg', q)
        if (url.length <= MAX_PHOTO_B64) return url
      }
    }
    throw new Error(tr().err.photoTooComplex)
  } finally {
    bitmap.close()
  }
}

/**
 * GIF: inviata così com'è, per non perdere l'animazione. Il formato GIF non contiene dati EXIF
 * né posizione. Si controlla solo che sia davvero una GIF e non troppo grande.
 */
export async function prepareGif(file: Blob): Promise<Blob> {
  if (file.size > MAX_IMAGE_BYTES) throw new Error(tr().err.fileTooBig)
  const head = new Uint8Array(await file.slice(0, 6).arrayBuffer())
  const sig = String.fromCharCode(...head)
  if (sig !== 'GIF87a' && sig !== 'GIF89a') throw new Error(tr().err.notImage)
  return file.type === 'image/gif' ? file : new Blob([file], { type: 'image/gif' })
}
