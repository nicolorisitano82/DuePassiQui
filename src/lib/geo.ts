import { tr } from '../i18n'
import type { Fix } from './geoCells'

export { areaOf, cellDistanceKm, cellOf, type Fix } from './geoCells'

/** Segue la posizione. Ritorna la funzione per smettere. */
export function watchFix(onFix: (f: Fix) => void, onError: (msg: string) => void): () => void {
  if (!('geolocation' in navigator)) {
    onError(tr().err.geoUnsupported)
    return () => {}
  }
  // Solo in sviluppo: posizione finta "lat,lon" (duepassiqui.devFix), per provare più identità
  // nella stessa zona anche dopo una ricarica, senza GPS.
  const dev = import.meta.env.DEV ? localStorage.getItem('duepassiqui.devFix')?.split(',').map(Number) : undefined
  if (dev?.length === 2 && dev.every(Number.isFinite)) {
    const t = setTimeout(() => onFix({ lat: dev[0], lon: dev[1], acc: 20 }), 50)
    return () => clearTimeout(t)
  }
  const id = navigator.geolocation.watchPosition(
    (p) => onFix({ lat: p.coords.latitude, lon: p.coords.longitude, acc: p.coords.accuracy }),
    (e) =>
      onError(
        e.code === e.PERMISSION_DENIED
          ? tr().err.geoDenied
          : tr().err.geoUnavailable(e.message),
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
