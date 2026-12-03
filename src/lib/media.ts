import { useSyncExternalStore } from 'react'

/**
 * Dispositivi audio/video scelti dall'utente (microfono, fotocamera, altoparlante).
 *
 * La scelta resta su questo dispositivo (localStorage) e vale per chiamate a due e di gruppo.
 * Se il dispositivo salvato non c'è più (cuffie scollegate), si usa quello predefinito.
 * I nomi dei dispositivi compaiono solo dopo il permesso di microfono/fotocamera: è una regola
 * del browser, che prima li nasconde per non identificare il dispositivo.
 */

const PREF_KEY = 'duepassiqui.devices'
export type DevicePrefs = { mic?: string; cam?: string; speaker?: string }
export type DeviceKind = keyof DevicePrefs

function load(): DevicePrefs {
  try {
    const p = JSON.parse(localStorage.getItem(PREF_KEY) ?? '{}')
    const s = (x: unknown) => (typeof x === 'string' && x ? x : undefined)
    return { mic: s(p.mic), cam: s(p.cam), speaker: s(p.speaker) }
  } catch {
    return {}
  }
}

type Snapshot = { prefs: DevicePrefs; mics: MediaDeviceInfo[]; cams: MediaDeviceInfo[]; speakers: MediaDeviceInfo[]; labeled: boolean }
let snapshot: Snapshot = { prefs: load(), mics: [], cams: [], speakers: [], labeled: false }
const listeners = new Set<() => void>()
const set = (patch: Partial<Snapshot>) => {
  snapshot = { ...snapshot, ...patch }
  listeners.forEach((f) => f())
}

/** L'uscita audio si può scegliere solo dove il browser lo consente (Chrome, Edge, Firefox desktop). */
export const canPickSpeaker = () => typeof HTMLMediaElement !== 'undefined' && 'setSinkId' in HTMLMediaElement.prototype

export async function refreshDevices() {
  if (!navigator.mediaDevices?.enumerateDevices) return
  try {
    const all = await navigator.mediaDevices.enumerateDevices()
    // "default"/"communications" sono alias di Chrome di un altro dispositivo: si mostrano come "Predefinito".
    const real = (k: MediaDeviceKind) => all.filter((d) => d.kind === k && d.deviceId && d.deviceId !== 'default' && d.deviceId !== 'communications')
    set({
      mics: real('audioinput'),
      cams: real('videoinput'),
      speakers: canPickSpeaker() ? real('audiooutput') : [],
      labeled: all.some((d) => d.label),
    })
  } catch {
    /* non disponibile */
  }
}

navigator.mediaDevices?.addEventListener?.('devicechange', () => void refreshDevices())

export function useDevices(): Snapshot {
  return useSyncExternalStore(
    (f) => (listeners.add(f), () => listeners.delete(f)),
    () => snapshot,
  )
}

export const devicePrefs = () => snapshot.prefs

export function setDevicePref(kind: DeviceKind, id: string | undefined) {
  const prefs = { ...snapshot.prefs, [kind]: id || undefined }
  try {
    localStorage.setItem(PREF_KEY, JSON.stringify(prefs))
  } catch {
    /* ignora */
  }
  set({ prefs })
}

/** Chiede il permesso solo per leggere i nomi dei dispositivi, poi spegne subito tutto. */
export async function unlockDeviceNames(video: boolean) {
  try {
    const s = await navigator.mediaDevices.getUserMedia({ audio: true, video })
    s.getTracks().forEach((t) => t.stop())
  } catch {
    /* negato: restano i nomi generici */
  }
  await refreshDevices()
}

// ---------- Vincoli per getUserMedia ----------

const AUDIO_BASE = { echoCancellation: true, noiseSuppression: true, autoGainControl: true }

export function audioConstraints(id = snapshot.prefs.mic): MediaTrackConstraints {
  return id ? { ...AUDIO_BASE, deviceId: { exact: id } } : AUDIO_BASE
}

export function videoConstraints(facing: 'user' | 'environment', id = snapshot.prefs.cam): MediaTrackConstraints {
  const base = { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } }
  return id ? { ...base, deviceId: { exact: id } } : { ...base, facingMode: facing }
}

/**
 * getUserMedia con i dispositivi scelti. Se quello salvato non c'è più (OverconstrainedError /
 * NotFoundError) riprova con il predefinito, così una cuffia scollegata non blocca la chiamata.
 */
export async function getUserMediaPreferred(audio: boolean, video: false | 'user' | 'environment'): Promise<MediaStream> {
  const want = (prefs: boolean) => ({
    audio: audio ? (prefs ? audioConstraints() : AUDIO_BASE) : false,
    video: video ? (prefs ? videoConstraints(video) : videoConstraints(video, '')) : false,
  })
  let stream: MediaStream
  try {
    stream = await navigator.mediaDevices.getUserMedia(want(true))
  } catch (e) {
    const name = (e as DOMException).name
    if (name !== 'OverconstrainedError' && name !== 'NotFoundError') throw e
    stream = await navigator.mediaDevices.getUserMedia(want(false))
  }
  void refreshDevices() // dopo il permesso i nomi diventano leggibili
  return stream
}

/** Nuova traccia di un solo tipo, per cambiare dispositivo durante la chiamata. */
export async function freshTrack(kind: 'audio' | 'video', id: string | undefined, facing: 'user' | 'environment' = 'user') {
  const s = await navigator.mediaDevices.getUserMedia(
    kind === 'audio' ? { audio: audioConstraints(id) } : { video: videoConstraints(facing, id) },
  )
  return s.getTracks()[0]
}

/** Uscita audio scelta (dove supportato). */
export function applySpeaker(el: HTMLMediaElement) {
  const id = snapshot.prefs.speaker
  const sink = el as HTMLMediaElement & { setSinkId?: (id: string) => Promise<void>; sinkId?: string }
  if (!sink.setSinkId || (sink.sinkId ?? '') === (id ?? '')) return
  void sink.setSinkId(id ?? '').catch(() => {})
}
