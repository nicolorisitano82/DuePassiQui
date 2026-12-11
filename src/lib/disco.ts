import { CALL_GATHER_STUN_MS } from './config'
import { gather, pickStun } from './calls'
import type { Payload } from './protocol'
import { e2eeConfig, MediaCrypt, mediaE2ee, newMediaKey } from './e2ee'

/**
 * Silent disco: in un gruppo (o evento) una persona fa da DJ e manda la musica a chi vuole
 * ascoltare, in cuffia, sincronizzata. Nessun server: un collegamento WebRTC diretto per
 * ascoltatore, solo in uscita dal DJ (stella), audio Opus stereo ad alta qualità.
 * La musica è un file scelto dal DJ, riprodotto sul suo telefono e "catturato" con Web Audio.
 * Si usa STUN fin dall'inizio: tra telefoni su reti mobili diverse il collegamento diretto puro
 * riesce di rado, e lo STUN vede solo gli indirizzi IP.
 */

export const DISCO_MAX_LISTENERS = 15
const REANNOUNCE_MS = 45_000
const KNOWN_TTL_MS = 120_000

type DiscoPayload = Extract<Payload, { t: 'gd-on' | 'gd-off' | 'gd-join' | 'gd-leave' | 'gd-offer' | 'gd-ans' }>

export type DiscoState =
  | {
      role: 'dj'
      gid: string
      sid: string
      title: string
      playing: boolean
      listeners: string[]
      tracks: string[]
      index: number
      /** Da dove viene la musica: file scelti, o l'audio del dispositivo (una scheda, un'app, il computer). */
      source: 'files' | 'device'
    }
  | {
      role: 'listener'
      gid: string
      sid: string
      dj: string
      title: string
      phase: 'joining' | 'live' | 'failed'
      stream?: MediaStream
    }

type Deps = {
  send: (to: string, p: Payload) => Promise<boolean>
  me: () => string | null
  members: (gid: string) => string[]
  stunList: () => string[]
}

/** Catturare l'audio del dispositivo (scheda del browser o sistema) è possibile sui computer, non sui telefoni. */
export const canCaptureAudio = () => typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getDisplayMedia

/**
 * Il browser condivide anche l'audio? Solo quelli basati su Chromium (Chrome, Edge, Brave, Opera)
 * da computer; Safari e Firefox condividono solo il video, i telefoni nulla.
 */
export function captureAudioLikely(): boolean {
  if (!canCaptureAudio()) return false
  const nav = navigator as Navigator & { userAgentData?: { brands?: { brand: string }[]; mobile?: boolean } }
  const ua = nav.userAgentData
  if (ua) return !ua.mobile && !!ua.brands?.some((b) => /Chromium|Google Chrome|Microsoft Edge/i.test(b.brand))
  return /Chrome\//.test(navigator.userAgent) && !/Mobile|Android/i.test(navigator.userAgent)
}

/** Esito della richiesta di condividere l'audio. */
export type CaptureResult = 'ok' | 'cancel' | 'noaudio' | 'system' | 'error'

const getDisplay = (o: DisplayMediaStreamOptions) => navigator.mediaDevices.getDisplayMedia(o)

function captureError(e: unknown): CaptureResult {
  const err = e as DOMException
  if (err?.name === 'NotAllowedError') {
    // "Permission denied by system": macOS non ha dato al browser la registrazione dello schermo.
    return /system/i.test(err.message ?? '') ? 'system' : 'cancel'
  }
  if (err?.name === 'AbortError' && /system/i.test(err.message ?? '')) return 'system'
  return 'error'
}

const randomHex = (n: number) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => b.toString(16).padStart(2, '0')).join('')

/** Opus stereo a 128 kbit/s: la musica, non la voce. */
function hifi(sdp: string) {
  const pt = /a=rtpmap:(\d+) opus\/48000\/2/i.exec(sdp)?.[1]
  if (!pt) return sdp
  return sdp.replace(new RegExp(`a=fmtp:${pt} ([^\\r\\n]*)`), (_m, params: string) => {
    const clean = params.split(';').filter((x) => !/^(stereo|sprop-stereo|maxaveragebitrate)=/.test(x.trim()))
    return `a=fmtp:${pt} ${[...clean, 'stereo=1', 'sprop-stereo=1', 'maxaveragebitrate=128000'].join(';')}`
  })
}

export class SilentDisco {
  private d: Deps
  private state: DiscoState | null = null
  private listeners = new Set<() => void>()
  private rev = 0
  /** Silent disco annunciate nei gruppi (per la barra "Ascolta"). */
  private known = new Map<string, { sid: string; dj: string; title: string; at: number }>()
  private pcs = new Map<string, RTCPeerConnection>()
  private announceTimer: ReturnType<typeof setInterval> | undefined
  // DJ: riproduzione locale e flusso da inviare
  private ctx: AudioContext | null = null
  private audio: HTMLAudioElement | null = null
  private out: MediaStream | null = null
  private urls: string[] = []
  // DJ con l'audio del dispositivo: la condivisione completa (video spento) e il misuratore
  private capture: MediaStream | null = null
  private meter: { ctx: AudioContext; an: AnalyserNode; buf: Float32Array<ArrayBuffer> } | null = null

  constructor(d: Deps) {
    this.d = d
  }

  subscribe = (f: () => void) => {
    this.listeners.add(f)
    return () => this.listeners.delete(f)
  }
  getState = () => this.state
  getRev = () => this.rev
  private emit() {
    this.rev++
    this.listeners.forEach((f) => f())
  }
  private set(s: DiscoState | null) {
    this.state = s
    this.emit()
  }

  /** Silent disco in corso in questo gruppo (annunciata da altri). */
  running(gid: string) {
    const k = this.known.get(gid)
    if (!k || Date.now() - k.at > KNOWN_TTL_MS) return null
    return k
  }

  get active() {
    return !!this.state
  }

  // ---------- DJ ----------

  async start(gid: string, files: File[]) {
    if (this.state || !files.length) return
    this.urls = files.map((f) => URL.createObjectURL(f))
    const ctx = new AudioContext()
    const audio = new Audio()
    audio.crossOrigin = 'anonymous'
    const src = ctx.createMediaElementSource(audio)
    const dest = ctx.createMediaStreamDestination()
    src.connect(dest)
    src.connect(ctx.destination) // il DJ sente la sua musica
    this.ctx = ctx
    this.audio = audio
    this.out = dest.stream
    audio.onended = () => this.next()
    const sid = randomHex(8)
    this.set({ role: 'dj', gid, sid, title: '', playing: false, listeners: [], tracks: files.map((f) => f.name.replace(/\.[^.]+$/, '')), index: 0, source: 'files' })
    await this.play(0)
    this.announceTimer = setInterval(() => this.announce(), REANNOUNCE_MS)
  }

  /**
   * Musica dall'audio del dispositivo: il browser chiede quale scheda o schermo condividere
   * (con "Condividi audio"); si tiene solo l'audio, il video viene fermato subito.
   * Così si può fare il DJ con qualunque cosa suoni sul computer (Spotify, YouTube…).
   * Restituisce false se annullato o se la scelta non aveva audio.
   */
  async startCapture(gid: string, title: string): Promise<CaptureResult> {
    if (this.state) this.stop() // una silent disco precedente rimasta aperta non deve bloccare
    let s: MediaStream
    try {
      s = await getDisplay({
        video: true,
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
        // Chrome: propone anche l'audio di sistema e non solo le schede.
        systemAudio: 'include',
      } as DisplayMediaStreamOptions)
    } catch (e) {
      const err = e as DOMException
      // Opzioni non capite da questo browser: si riprova con le richieste di base.
      if (err?.name === 'TypeError' || err?.name === 'NotSupportedError' || err?.name === 'OverconstrainedError') {
        try {
          s = await getDisplay({ video: true, audio: true })
        } catch (e2) {
          return captureError(e2)
        }
      } else return captureError(e)
    }
    const audio = s.getAudioTracks()
    const video = s.getVideoTracks()
    if (!audio.length) {
      s.getTracks().forEach((t) => t.stop())
      return 'noaudio'
    }
    // Il video non viene inviato ma resta aperto (spento): su alcuni browser fermarlo chiude
    // anche l'audio condiviso e la silent disco finirebbe appena partita.
    video.forEach((t) => {
      t.enabled = false
      void t.applyConstraints({ frameRate: 1, width: 16, height: 16 }).catch(() => {})
      t.onended = () => this.stop() // "Interrompi condivisione" del browser
    })
    audio.forEach((t) => {
      try {
        t.contentHint = 'music'
      } catch {
        /* non supportato */
      }
      t.onended = () => this.stop()
    })
    this.out = new MediaStream(audio)
    this.capture = s
    const sid = randomHex(8)
    this.set({ role: 'dj', gid, sid, title, playing: true, listeners: [], tracks: [], index: 0, source: 'device' })
    this.announce()
    this.announceTimer = setInterval(() => this.announce(), REANNOUNCE_MS)
    return 'ok'
  }

  /** Livello del suono condiviso (0–1), per mostrare al DJ che l'audio arriva davvero. */
  level(): number {
    const s = this.state
    if (s?.role !== 'dj' || s.source !== 'device' || !this.out) return 0
    if (!this.meter) {
      try {
        const ctx = new AudioContext()
        const an = ctx.createAnalyser()
        an.fftSize = 512
        ctx.createMediaStreamSource(this.out).connect(an)
        this.meter = { ctx, an, buf: new Float32Array(an.fftSize) }
      } catch {
        return 0
      }
    }
    const { an, buf, ctx } = this.meter
    if (ctx.state === 'suspended') void ctx.resume().catch(() => {})
    an.getFloatTimeDomainData(buf)
    let sum = 0
    for (const v of buf) sum += v * v
    return Math.min(1, Math.sqrt(sum / buf.length) * 4)
  }

  private async play(index: number) {
    const s = this.state
    if (!s || s.role !== 'dj' || !this.audio || !this.ctx) return
    const i = ((index % this.urls.length) + this.urls.length) % this.urls.length
    this.audio.src = this.urls[i]
    await this.ctx.resume().catch(() => {})
    await this.audio.play().catch(() => {})
    this.set({ ...s, index: i, title: s.tracks[i], playing: true })
    this.announce()
  }

  next() {
    const s = this.state
    if (s?.role === 'dj') void this.play(s.index + 1)
  }

  togglePlay() {
    const s = this.state
    if (s?.role !== 'dj' || !this.audio) return
    if (this.audio.paused) void this.audio.play().catch(() => {})
    else this.audio.pause()
    this.set({ ...s, playing: !this.audio.paused })
  }

  private announce() {
    const s = this.state
    if (s?.role !== 'dj') return
    for (const pk of this.d.members(s.gid)) void this.d.send(pk, { t: 'gd-on', gid: s.gid, sid: s.sid, title: s.title })
  }

  // ---------- Ascoltatore ----------

  async join(gid: string) {
    const k = this.running(gid)
    if (this.state || !k) return
    this.set({ role: 'listener', gid, sid: k.sid, dj: k.dj, title: k.title, phase: 'joining' })
    await this.d.send(k.dj, { t: 'gd-join', gid, sid: k.sid })
    setTimeout(() => {
      const s = this.state
      if (s?.role === 'listener' && s.sid === k.sid && s.phase === 'joining') this.set({ ...s, phase: 'failed' })
    }, 30_000)
  }

  // ---------- Fine ----------

  stop() {
    const s = this.state
    if (!s) return
    if (s.role === 'dj') {
      for (const pk of this.d.members(s.gid)) void this.d.send(pk, { t: 'gd-off', gid: s.gid, sid: s.sid })
      if (s.source === 'device') {
        this.capture?.getTracks().forEach((t) => t.stop())
        this.out?.getTracks().forEach((t) => t.stop())
        void this.meter?.ctx.close().catch(() => {})
        this.meter = null
        this.capture = null
      }
      this.audio?.pause()
      void this.ctx?.close().catch(() => {})
      this.urls.forEach((u) => URL.revokeObjectURL(u))
      this.ctx = null
      this.audio = null
      this.out = null
      this.urls = []
    } else {
      void this.d.send(s.dj, { t: 'gd-leave', gid: s.gid, sid: s.sid })
    }
    clearInterval(this.announceTimer)
    this.pcs.forEach((pc) => pc.close())
    this.pcs.clear()
    this.set(null)
  }

  /** Il gruppo è finito o sono uscito: si chiude. */
  endGroup(gid: string) {
    if (this.state?.gid === gid) this.stop()
    this.known.delete(gid)
  }

  // ---------- Messaggi ----------

  onPayload(gid: string, from: string, p: DiscoPayload) {
    const s = this.state
    switch (p.t) {
      case 'gd-on':
        this.known.set(gid, { sid: p.sid, dj: from, title: p.title, at: Date.now() })
        if (s?.role === 'listener' && s.sid === p.sid && s.title !== p.title) this.set({ ...s, title: p.title })
        else this.emit()
        return
      case 'gd-off':
        if (this.known.get(gid)?.sid === p.sid) this.known.delete(gid)
        if (s?.role === 'listener' && s.sid === p.sid) {
          this.pcs.forEach((pc) => pc.close())
          this.pcs.clear()
          this.set(null)
        } else this.emit()
        return
      case 'gd-join':
        if (s?.role !== 'dj' || s.sid !== p.sid || s.listeners.includes(from) || s.listeners.length >= DISCO_MAX_LISTENERS) return
        this.set({ ...s, listeners: [...s.listeners, from] })
        void this.offer(from)
        return
      case 'gd-leave':
        if (s?.role !== 'dj' || s.sid !== p.sid) return
        this.pcs.get(from)?.close()
        this.pcs.delete(from)
        this.set({ ...s, listeners: s.listeners.filter((x) => x !== from) })
        return
      case 'gd-offer':
        if (s?.role !== 'listener' || s.sid !== p.sid || from !== s.dj) return
        void this.answer(from, p.sdp, p.k)
        return
      case 'gd-ans': {
        const pc = this.pcs.get(from)
        if (s?.role !== 'dj' || s.sid !== p.sid || !pc) return
        // L'ascoltatore sa decifrare: da qui la musica esce cifrata (vedi e2ee.ts).
        this.crypts.get(from)?.setKeys(p.k ? this.djKey : undefined, p.k ? this.djKey : undefined)
        void pc.setRemoteDescription({ type: 'answer', sdp: p.sdp }).catch(() => {})
        return
      }
    }
  }

  private newPc() {
    return new RTCPeerConnection({ iceServers: pickStun(this.d.stunList()), ...e2eeConfig() })
  }

  /** Chiave della musica di questa silent disco (DJ), passata nell'offerta. */
  private djKey: string | undefined
  private djSid: string | undefined
  private crypts = new Map<string, MediaCrypt>()

  /** DJ → ascoltatore: offerta con la sola traccia audio in uscita. */
  private async offer(to: string) {
    const s = this.state
    if (s?.role !== 'dj' || !this.out) return
    const pc = this.newPc()
    this.pcs.set(to, pc)
    for (const t of this.out.getAudioTracks()) pc.addTrack(t, this.out)
    if (this.djSid !== s.sid) {
      this.djSid = s.sid
      this.djKey = newMediaKey()
    }
    if (this.djKey) {
      this.crypts.get(to)?.close()
      this.crypts.set(to, new MediaCrypt(pc)) // la chiave si attiva se l'ascoltatore sa decifrare
    }
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
        const cur = this.state
        if (cur?.role === 'dj') this.set({ ...cur, listeners: cur.listeners.filter((x) => x !== to) })
      }
    }
    const offer = await pc.createOffer()
    await pc.setLocalDescription({ type: 'offer', sdp: hifi(offer.sdp ?? '') })
    const sdp = await gather(pc, CALL_GATHER_STUN_MS)
    const cur = this.state
    if (cur?.role !== 'dj' || cur.sid !== s.sid) return pc.close()
    const k = this.djKey
    await this.d.send(to, { t: 'gd-offer', gid: s.gid, sid: s.sid, sdp, ...(k ? { k } : {}) })
  }

  /** Ascoltatore: risposta, poi la musica arriva come flusso audio. */
  private async answer(from: string, sdp: string, key?: string) {
    const k = key && mediaE2ee() ? key : undefined
    const s = this.state
    if (s?.role !== 'listener') return
    this.pcs.get(from)?.close()
    const pc = this.newPc()
    this.pcs.set(from, pc)
    pc.ontrack = (e) => {
      const cur = this.state
      if (cur?.role === 'listener') this.set({ ...cur, phase: 'live', stream: e.streams[0] ?? new MediaStream([e.track]) })
    }
    pc.onconnectionstatechange = () => {
      const cur = this.state
      if (pc.connectionState === 'failed' && cur?.role === 'listener') this.set({ ...cur, phase: 'failed' })
    }
    await pc.setRemoteDescription({ type: 'offer', sdp: hifi(sdp) })
    if (k) new MediaCrypt(pc).setKeys(k, k)
    const ans = await pc.createAnswer()
    await pc.setLocalDescription({ type: 'answer', sdp: hifi(ans.sdp ?? '') })
    const local = await gather(pc, CALL_GATHER_STUN_MS)
    const cur = this.state
    if (cur?.role !== 'listener' || cur.sid !== s.sid) return pc.close()
    // k nella risposta: "so decifrare" (il DJ non ha bisogno di una chiave mia: io non mando nulla).
    await this.d.send(from, { t: 'gd-ans', gid: s.gid, sid: s.sid, sdp: local, ...(k ? { k: '1' } : {}) })
  }
}
