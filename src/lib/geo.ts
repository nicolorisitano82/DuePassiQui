import ngeohash from 'ngeohash'
import { GEOHASH_PRECISION } from './config'

export type Fix = { lat: number; lon: number; acc: number }

/** Cella geohash della posizione. È l'unico dato di posizione che esce in chiaro. */
export function cellOf(fix: Fix): string {
  return ngeohash.encode(fix.lat, fix.lon, GEOHASH_PRECISION)
}

type Box = [minLat: number, minLon: number, maxLat: number, maxLon: number]

const KM_PER_DEG_LAT = 111.32

/** Distanza minima (km, approssimata) tra due rettangoli lat/lon vicini. */
function boxDistanceKm(a: Box, b: Box): number {
  const midLat = ((a[0] + a[2]) / 2) * (Math.PI / 180)
  const dLat = Math.max(0, b[0] - a[2], a[0] - b[2]) * KM_PER_DEG_LAT
  const dLon = Math.max(0, b[1] - a[3], a[1] - b[3]) * KM_PER_DEG_LAT * Math.cos(midLat)
  return Math.hypot(dLat, dLon)
}

/** Distanza minima tra due celle geohash (0 se coincidono o si toccano). */
export function cellDistanceKm(a: string, b: string): number {
  return boxDistanceKm(ngeohash.decode_bbox(a) as Box, ngeohash.decode_bbox(b) as Box)
}

const areaCache = new Map<string, string[]>()

/**
 * Celle da ascoltare: tutte quelle (alla precisione indicata) che hanno almeno un punto entro
 * `radiusKm` dalla propria. Una cella a 6 caratteri è ~1.2 × 0.6 km all'equatore, a 5 caratteri
 * ~4.9 × 4.9 km (più strette in longitudine salendo di latitudine). Il filtro lo applica il relay
 * (#g), quindi al telefono arrivano solo gli annunci della zona.
 */
export function areaOf(fullCell: string, radiusKm: number, precision = GEOHASH_PRECISION): string[] {
  const cell = fullCell.slice(0, precision)
  const key = `${cell}:${radiusKm}`
  const cached = areaCache.get(key)
  if (cached) return cached

  const own = ngeohash.decode_bbox(cell) as Box
  const cellH = (own[2] - own[0]) * KM_PER_DEG_LAT
  const cellW = (own[3] - own[1]) * KM_PER_DEG_LAT * Math.cos((((own[0] + own[2]) / 2) * Math.PI) / 180)
  const stepsN = Math.ceil(radiusKm / cellH)
  const stepsE = Math.ceil(radiusKm / cellW)

  const out: string[] = []
  for (let i = -stepsN; i <= stepsN; i++) {
    for (let j = -stepsE; j <= stepsE; j++) {
      const h = i === 0 && j === 0 ? cell : ngeohash.neighbor(cell, [i, j])
      if (boxDistanceKm(own, ngeohash.decode_bbox(h) as Box) <= radiusKm) out.push(h)
    }
  }
  areaCache.set(key, out)
  return out
}

/** Segue la posizione. Ritorna la funzione per smettere. */
export function watchFix(onFix: (f: Fix) => void, onError: (msg: string) => void): () => void {
  if (!('geolocation' in navigator)) {
    onError('Geolocalizzazione non disponibile su questo browser.')
    return () => {}
  }
  const id = navigator.geolocation.watchPosition(
    (p) => onFix({ lat: p.coords.latitude, lon: p.coords.longitude, acc: p.coords.accuracy }),
    (e) =>
      onError(
        e.code === e.PERMISSION_DENIED
          ? 'Permesso posizione negato. Serve per trovare persone in zona.'
          : 'Posizione non disponibile: ' + e.message,
      ),
    { enableHighAccuracy: false, maximumAge: 30_000, timeout: 30_000 },
  )
  return () => navigator.geolocation.clearWatch(id)
}

/** Posizione precisa una tantum (solo per condividerla in chat, su scelta esplicita). */
export function preciseFix(): Promise<Fix> {
  return new Promise((resolve, reject) =>
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lon: p.coords.longitude, acc: p.coords.accuracy }),
      (e) => reject(new Error(e.message)),
      { enableHighAccuracy: true, maximumAge: 0, timeout: 20_000 },
    ),
  )
}
