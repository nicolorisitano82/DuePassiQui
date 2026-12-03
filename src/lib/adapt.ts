/**
 * Video adattato alla connessione, senza server: ogni telefono regola SOLO quello che invia.
 *
 * Il controllo di congestione di WebRTC (GCC) adatta già il bitrate, ma tende a mantenere la
 * risoluzione piena e a far scendere la qualità fino a immagini a blocchi o a scatti. Qui si
 * leggono ogni 2 secondi le statistiche della connessione (banda stimata, pacchetti persi,
 * latenza, limiti della CPU) e si sceglie un gradino della scala: risoluzione, fotogrammi e
 * bitrate massimo insieme. Si scende in fretta e si risale con calma, per non oscillare.
 *
 * Partenza in base alla rete dichiarata dal browser (Network Information API, dove esiste):
 * "risparmio dati" o 2G/3G partono già bassi.
 */

type Step = { kbps: number; scale: number; fps: number }

/** Scala per una sorgente 720p: 720p → 480p → 360p → 240p → 180p. */
export const LADDER: Step[] = [
  { kbps: 2500, scale: 1, fps: 30 },
  { kbps: 1200, scale: 1, fps: 30 },
  { kbps: 700, scale: 1.5, fps: 30 },
  { kbps: 400, scale: 2, fps: 24 },
  { kbps: 200, scale: 3, fps: 15 },
  { kbps: 100, scale: 4, fps: 12 },
]

export type VideoQuality = 'hd' | 'sd' | 'low'
export const qualityOf = (level: number): VideoQuality => (level <= 1 ? 'hd' : level <= 3 ? 'sd' : 'low')

const INTERVAL_MS = 2_000

type NetInfo = { saveData?: boolean; effectiveType?: string }

function startLevel(): number {
  const c = (navigator as Navigator & { connection?: NetInfo }).connection
  if (c?.saveData) return 4
  if (c?.effectiveType === 'slow-2g' || c?.effectiveType === '2g') return 5
  if (c?.effectiveType === '3g') return 4
  return 2 // si parte da 480p e si sale se la rete lo consente
}

export class VideoAdapter {
  private level = startLevel()
  private timer: ReturnType<typeof setInterval> | undefined
  private good = 0
  private bad = 0
  private cpu = 0
  private lastDownAt = 0
  private stopped = false
  private pc: RTCPeerConnection
  private onChange: (q: { level: number; quality: VideoQuality; kbps?: number }) => void

  /**
   * `top`: gradino più alto consentito (0 = 720p). Nelle chiamate di gruppo ogni telefono invia
   * una copia per ogni persona: con più collegamenti si limita la qualità massima.
   */
  private top = 0

  constructor(pc: RTCPeerConnection, onChange: VideoAdapter['onChange'], opts: { top?: number } = {}) {
    this.pc = pc
    this.onChange = onChange
    this.setTop(opts.top ?? 0, false)
  }

  setTop(top: number, apply = true) {
    this.top = Math.max(0, Math.min(LADDER.length - 1, top))
    if (this.level < this.top) {
      this.level = this.top
      if (apply) void this.apply()
    }
  }

  /** Da chiamare a connessione stabilita (prima i parametri dei mittenti non sono pronti). */
  start() {
    if (this.timer || this.stopped) return
    void this.apply()
    void this.prioritizeAudio()
    this.timer = setInterval(() => void this.tick(), INTERVAL_MS)
  }

  stop() {
    this.stopped = true
    clearInterval(this.timer)
  }

  /** Dopo un cambio di fotocamera: la nuova traccia riparte con i limiti attuali. */
  reapply() {
    void this.apply()
  }

  private videoSender() {
    return this.pc.getSenders().find((s) => s.track?.kind === 'video')
  }

  private async apply(kbps?: number) {
    const sender = this.videoSender()
    if (!sender) return
    const step = LADDER[this.level]
    try {
      const params = sender.getParameters()
      if (!params.encodings?.length) params.encodings = [{}]
      const enc = params.encodings[0]
      enc.maxBitrate = step.kbps * 1000
      enc.scaleResolutionDownBy = step.scale
      enc.maxFramerate = step.fps
      // Con poca banda meglio scendere un po' di risoluzione e di fotogrammi insieme.
      ;(params as RTCRtpSendParameters & { degradationPreference?: string }).degradationPreference = 'balanced'
      await sender.setParameters(params)
    } catch {
      /* browser senza setParameters completo: resta il solo adattamento di WebRTC */
    }
    this.onChange({ level: this.level, quality: qualityOf(this.level), kbps })
  }

  /** L'audio conta più del video: con rete scarsa i suoi pacchetti passano prima. */
  private async prioritizeAudio() {
    const sender = this.pc.getSenders().find((s) => s.track?.kind === 'audio')
    if (!sender) return
    try {
      const params = sender.getParameters()
      if (!params.encodings?.length) return
      const enc = params.encodings[0] as RTCRtpEncodingParameters & { priority?: string; networkPriority?: string }
      enc.priority = 'high'
      enc.networkPriority = 'high'
      await sender.setParameters(params)
    } catch {
      /* non supportato */
    }
  }

  private async tick() {
    if (this.stopped || this.pc.connectionState !== 'connected') return
    const sender = this.videoSender()
    if (!sender?.track || !sender.track.enabled) return // fotocamera spenta: niente da regolare
    let report: RTCStatsReport
    try {
      report = await this.pc.getStats()
    } catch {
      return
    }
    let avail: number | undefined
    let loss: number | undefined
    let rtt: number | undefined
    let limit: string | undefined
    let sentKbps: number | undefined
    report.forEach((s) => {
      if (s.type === 'candidate-pair' && s.nominated && s.state === 'succeeded' && s.availableOutgoingBitrate) {
        avail = s.availableOutgoingBitrate / 1000
      } else if (s.type === 'remote-inbound-rtp' && s.kind === 'video') {
        if (typeof s.fractionLost === 'number') loss = s.fractionLost
        if (typeof s.roundTripTime === 'number') rtt = s.roundTripTime
      } else if (s.type === 'outbound-rtp' && s.kind === 'video') {
        limit = s.qualityLimitationReason
        sentKbps = this.rate(s.bytesSent, s.timestamp)
      }
    })

    const cur = LADDER[this.level].kbps
    const up = LADDER[this.level - 1]?.kbps
    const isBad = (loss ?? 0) > 0.1 || (rtt ?? 0) > 0.5 || (avail !== undefined && avail < cur * 0.7)
    const isGood = (loss ?? 0) < 0.03 && (rtt ?? 0) < 0.3 && (avail === undefined || (up !== undefined && avail > up * 1.2))
    this.cpu = limit === 'cpu' ? this.cpu + 1 : 0

    if ((loss ?? 0) > 0.2 || (isBad && ++this.bad >= 2) || this.cpu >= 3) {
      this.good = this.bad = this.cpu = 0
      if (this.level < LADDER.length - 1) {
        this.level++
        this.lastDownAt = Date.now()
        return this.apply(sentKbps)
      }
    } else if (!isBad) {
      this.bad = 0
      // Si risale dopo 8 s di rete buona (12 s senza stima di banda, es. Firefox), e mai entro
      // 15 s dall'ultima discesa.
      const need = avail === undefined ? 6 : 4
      if (isGood && ++this.good >= need && this.level > this.top && Date.now() - this.lastDownAt > 15_000) {
        this.good = 0
        this.level--
        return this.apply(sentKbps)
      }
      if (!isGood) this.good = 0
    }
    this.onChange({ level: this.level, quality: qualityOf(this.level), kbps: sentKbps })
  }

  private prevBytes?: { bytes: number; ts: number }
  private rate(bytes: number | undefined, ts: number) {
    if (typeof bytes !== 'number') return undefined
    const p = this.prevBytes
    this.prevBytes = { bytes, ts }
    if (!p || ts <= p.ts) return undefined
    return Math.round(((bytes - p.bytes) * 8) / (ts - p.ts)) // kbit/s (ts in ms)
  }
}
