import { MAX_IMAGE_BYTES } from './config'
import type { SiteConfig } from './siteConfig'
import { tr } from '../i18n'

/**
 * GIF dai cataloghi pubblici (GIPHY).
 *
 * Solo chi invia contatta GIPHY: cerca, vede le anteprime e scarica la GIF scelta. L'app poi la
 * invia cifrata via Blossom come una foto, quindi chi riceve non contatta mai GIPHY (GIPHY non
 * vede il suo IP né con chi parli). Chiave API in config.json; senza chiave la funzione è spenta.
 */

export type Gif = {
  id: string
  title: string
  preview: { url: string; width: number; height: number }
  send: { url: string; size: number }
}

export type GifPage = { items: Gif[]; next: number | null }

const API = 'https://api.giphy.com/v1/gifs'
const PAGE = 24

/** Solo file dalla CDN di GIPHY. */
const isGiphyMedia = (u: string) => {
  try {
    const url = new URL(u)
    return url.protocol === 'https:' && /^media\d*\.giphy\.com$|^i\.giphy\.com$/.test(url.hostname)
  } catch {
    return false
  }
}

type Img = { url?: string; width?: string; height?: string; size?: string }
type Raw = { id?: string; title?: string; images?: Record<string, Img> }

/** Sopra questa dimensione l'originale non si invia: si usa una versione ridotta (dati mobili). */
const ORIGINAL_MAX = 3 * 1024 * 1024

function toGif(r: Raw): Gif | null {
  const im = r.images ?? {}
  // Anteprima leggera per la griglia (200 px di larghezza, meno fotogrammi).
  const prev = im.fixed_width_downsampled ?? im.fixed_width_small ?? im.fixed_width ?? im.preview_gif
  const ok = (x?: Img, max = MAX_IMAGE_BYTES) => !!x?.url && Number(x.size || 0) > 0 && Number(x.size) <= max
  // Da inviare: l'originale se leggero, altrimenti 200 px di altezza (circa 1 MB).
  const send = [
    ok(im.original, ORIGINAL_MAX) ? im.original : undefined,
    im.downsized,
    im.fixed_height,
    im.fixed_width,
    im.fixed_height_downsampled,
  ].find((x) => ok(x))
  if (!r.id || !prev?.url || !send?.url || !isGiphyMedia(prev.url) || !isGiphyMedia(send.url)) return null
  return {
    id: r.id,
    title: (r.title ?? '').slice(0, 120),
    preview: { url: prev.url, width: Number(prev.width) || 100, height: Number(prev.height) || 100 },
    send: { url: send.url, size: Number(send.size) },
  }
}

/** Tendenze (query vuota) o ricerca. */
export async function searchGifs(
  cfg: SiteConfig['gifs'],
  query: string,
  lang: string,
  offset = 0,
  signal?: AbortSignal,
): Promise<GifPage> {
  const q = query.trim()
  const params = new URLSearchParams({
    api_key: cfg.apiKey,
    limit: String(PAGE),
    offset: String(offset),
    rating: cfg.rating,
    bundle: 'messaging_non_clips',
  })
  if (q) {
    params.set('q', q.slice(0, 50))
    params.set('lang', lang)
  }
  const res = await fetch(`${API}/${q ? 'search' : 'trending'}?${params}`, {
    signal,
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
  })
  if (!res.ok) throw new Error(`GIPHY ${res.status}`)
  const body = (await res.json()) as { data?: Raw[]; pagination?: { offset?: number; count?: number; total_count?: number } }
  const items = (body.data ?? []).map(toGif).filter((g): g is Gif => !!g)
  const p = body.pagination ?? {}
  const end = (p.offset ?? 0) + (p.count ?? 0)
  return { items, next: p.total_count && end < p.total_count ? end : null }
}

/** Scarica la GIF scelta (dalla sola CDN GIPHY) per inviarla cifrata. */
export async function downloadGif(g: Gif): Promise<File> {
  if (!isGiphyMedia(g.send.url)) throw new Error(tr().err.linkNotAllowed)
  const res = await fetch(g.send.url, { credentials: 'omit', referrerPolicy: 'no-referrer' })
  if (!res.ok) throw new Error(`GIPHY ${res.status}`)
  const blob = await res.blob()
  if (blob.size > MAX_IMAGE_BYTES) throw new Error(tr().err.fileTooBig)
  return new File([blob], `${g.id}.gif`, { type: 'image/gif' })
}
