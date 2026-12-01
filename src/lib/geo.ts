import ngeohash from 'ngeohash'
import { GEOHASH_PRECISION } from './config'

export type Fix = { lat: number; lon: number; acc: number }

/** Cella geohash della posizione. È l'unico dato di posizione che esce in chiaro. */
export function cellOf(fix: Fix): string {
  return ngeohash.encode(fix.lat, fix.lon, GEOHASH_PRECISION)
}

/** Cella + 8 vicine: area di ascolto. */
export function areaOf(cell: string): string[] {
  return [cell, ...ngeohash.neighbors(cell)]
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
