import { CALL_CONNECT_MS, CALL_GATHER_MS, CALL_GATHER_STUN_MS, CALL_RING_MS } from './config'
import type { CallEndReason, Payload } from './protocol'
import { VideoAdapter, type VideoQuality } from './adapt'
import { freshTrack, getUserMediaPreferred, setDevicePref, type DeviceKind } from './media'

/**
 * Chiamate audio/video dirette (WebRTC), a livelli:
 *
 *  1. Predefinito: connessione DIRETTA, nessun server. Il browser usa gli indirizzi del
 *     dispositivo (IPv6 compreso, esposto dopo il permesso di fotocamera/microfono) e quelli
 *     scoperti dall'altra persona durante i controlli di connessione ("peer-reflexive").
 *     Funziona sulla stessa rete, con IPv6, o se almeno uno dei due è raggiungibile.
 *  2. Se non si collega: chi chiama può riprovare con un server STUN (2 a caso da una lista
 *     pubblica, o quelli in config.json). Lo STUN vede solo l'IP, mai audio o video.
 *  3. Mai TURN: audio e video non passano da nessun server.
 *
 * Offerta e risposta (SDP completi, senza trickle) viaggiano nella chat cifrata NIP-17, firmati
 * dalle chiavi della chat: l'impronta DTLS contenuta nell'SDP impedisce intercettazioni.
 * Audio e video sono cifrati di serie (DTLS-SRTP). In una connessione diretta l'altra persona
 * vede il tuo indirizzo IP: l'interfaccia lo dice prima di chiamare e di rispondere.
 */

export type CallPhase = 'outgoing' | 'incoming' | 'connecting' | 'active' | 'failed' | 'ended'

export type CallState = {
  cid: string
  peer: string
  video: boolean
  dir: 'out' | 'in'
  stun: boolean
  phase: CallPhase
  reason?: CallEndReason | 'unreachable' | 'media'
  error?: string
  local?: MediaStream
  remote?: MediaStream
  muted: boolean
  camOff: boolean
  facing: 'user' | 'environment'
  startedAt?: number
  /** Qualità del video inviato, regolata sulla connessione (vedi adapt.ts). */
  quality?: VideoQuality
  kbps?: number
}

type Send = (to: string, p: Payload) => Promise<boolean>

const randomHex = (bytes: number) =>
  Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (b) => b.toString(16).padStart(2, '0')).join('')

export function pickStun(list: string[]): RTCIceServer[] {
  const shuffled = [...list].sort(() => Math.random() - 0.5)
  return [{ urls: shuffled.slice(0, 2) }]
}

export function gather(pc: RTCPeerConnection, ms: number): Promise<string> {
  return new Promise((resolve) => {
    const done = () => resolve(pc.localDescription!.sdp)
    if (pc.iceGatheringState === 'complete') return done()
    const timer = setTimeout(done, ms)
    pc.addEventListener('icegatheringstatechange', () => {
      if (pc.iceGatheringState === 'complete') {
        clearTimeout(timer)
        done()
      }
    })
  })
}

/** Microfono e fotocamera scelti nel Profilo (o i predefiniti). */
const getMedia = (video: boolean, facing: 'user' | 'environment') => getUserMediaPreferred(true, video ? facing : false)

export class Calls {
  private state: CallState | null = null
  private listeners = new Set<() => void>()
  private pc: RTCPeerConnection | null = null
  private adapter: VideoAdapter | null = null
  private offerSdp: string | null = null
  private timer: ReturnType<typeof setTimeout> | undefined
  private closeTimer: ReturnType<typeof setTimeout> | undefined
  private send: Send
  private stunList: () => string[]

  constructor(send: Send, stunList: () => string[]) {
    this.send = send
    this.stunList = stunList
  }

  // --- store per React ---
  subscribe = (fn: () => void) => {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }
  getState = () => this.state
  private set(patch: Partial<CallState> | null) {
    this.state = patch === null ? null : ({ ...(this.state as CallState), ...patch } as CallState)
    this.listeners.forEach((f) => f())
  }

  get busy() {
    return !!this.state && this.state.phase !== 'ended' && this.state.phase !== 'failed'
  }

  // --- connessione ---
  private createPc(stun: boolean) {
    const pc = new RTCPeerConnection({ iceServers: stun ? pickStun(this.stunList()) : [] })
    if (this.state?.video) {
      this.adapter = new VideoAdapter(pc, ({ quality, kbps }) => {
        const st = this.state
        if (st && (st.quality !== quality || st.kbps !== kbps)) this.set({ quality, kbps })
      })
    }
    pc.ontrack = (e) => {
      const remote = e.streams[0] ?? new MediaStream([e.track])
      this.set({ remote })
    }
    pc.onconnectionstatechange = () => {
      const s = pc.connectionState
      if (s === 'connected') {
        clearTimeout(this.timer)
        if (this.state?.phase !== 'active') this.set({ phase: 'active', startedAt: Date.now() })
        this.adapter?.start()
      } else if (s === 'failed') {
        this.fail('unreachable')
      } else if (s === 'disconnected') {
        // Breve interruzione di rete: si aspetta un po' prima di chiudere.
        clearTimeout(this.timer)
        this.timer = setTimeout(() => pc.connectionState !== 'connected' && this.fail('unreachable'), 8_000)
      }
    }
    this.pc = pc
    return pc
  }

  private armConnectTimeout() {
    clearTimeout(this.timer)
    this.timer = setTimeout(() => {
      if (this.state && this.state.phase !== 'active') this.fail('unreachable')
    }, CALL_CONNECT_MS)
  }

  private cleanup() {
    clearTimeout(this.timer)
    this.state?.local?.getTracks().forEach((t) => t.stop())
    this.adapter?.stop()
    this.adapter = null
    this.pc?.close()
    this.pc = null
    this.offerSdp = null
  }

  /** Errore di connessione: si chiude e si informa l'altra persona; resta visibile per riprovare. */
  private fail(reason: CallState['reason'], error?: string) {
    const st = this.state
    if (!st || st.phase === 'ended' || st.phase === 'failed') return
    void this.send(st.peer, { t: 'call-end', cid: st.cid, reason: 'failed' })
    this.cleanup()
    this.set({ phase: 'failed', reason, error, local: undefined, remote: undefined })
  }

  private finish(reason: CallEndReason) {
    if (!this.state) return
    this.cleanup()
    this.set({ phase: 'ended', reason, local: undefined, remote: undefined })
    clearTimeout(this.closeTimer)
    this.closeTimer = setTimeout(() => this.state?.phase === 'ended' && this.set(null), 2_000)
  }

  // --- azioni ---

  /** Chiama. `stun` = false: solo connessione diretta (predefinito). */
  async start(peer: string, video: boolean, stun = false) {
    if (this.busy) return
    clearTimeout(this.closeTimer)
    const cid = randomHex(8)
    this.state = null
    this.set({ cid, peer, video, dir: 'out', stun, phase: 'outgoing', muted: false, camOff: false, facing: 'user' })
    let local: MediaStream
    try {
      local = await getMedia(video, 'user')
    } catch (e) {
      this.cleanup()
      this.set({ phase: 'failed', reason: 'media', error: (e as Error).message })
      return
    }
    if (this.getState()?.cid !== cid) return local.getTracks().forEach((t) => t.stop())
    this.set({ local })
    const pc = this.createPc(stun)
    local.getTracks().forEach((t) => pc.addTrack(t, local))
    await pc.setLocalDescription(await pc.createOffer())
    const sdp = await gather(pc, stun ? CALL_GATHER_STUN_MS : CALL_GATHER_MS)
    if (this.getState()?.cid !== cid) return
    const ok = await this.send(peer, { t: 'call', cid, video, stun, sdp })
    if (!ok) return this.fail('unreachable')
    clearTimeout(this.timer)
    this.timer = setTimeout(() => {
      const cur = this.getState()
      if (cur?.cid === cid && cur.phase === 'outgoing') {
        void this.send(peer, { t: 'call-end', cid, reason: 'timeout' })
        this.finish('timeout')
      }
    }, CALL_RING_MS)
  }

  async accept() {
    const st = this.state
    if (!st || st.phase !== 'incoming' || !this.offerSdp) return
    const { cid, peer, video, stun } = st
    this.set({ phase: 'connecting' })
    let local: MediaStream
    try {
      local = await getMedia(video, 'user')
    } catch (e) {
      void this.send(peer, { t: 'call-end', cid, reason: 'failed' })
      this.cleanup()
      this.set({ phase: 'failed', reason: 'media', error: (e as Error).message })
      return
    }
    if (this.getState()?.cid !== cid) return local.getTracks().forEach((t) => t.stop())
    this.set({ local })
    const pc = this.createPc(stun)
    await pc.setRemoteDescription({ type: 'offer', sdp: this.offerSdp })
    local.getTracks().forEach((t) => pc.addTrack(t, local))
    await pc.setLocalDescription(await pc.createAnswer())
    const sdp = await gather(pc, stun ? CALL_GATHER_STUN_MS : CALL_GATHER_MS)
    if (this.getState()?.cid !== cid) return
    if (!(await this.send(peer, { t: 'call-ans', cid, sdp }))) return this.fail('unreachable')
    this.armConnectTimeout()
  }

  decline() {
    const st = this.state
    if (!st || st.phase !== 'incoming') return
    void this.send(st.peer, { t: 'call-end', cid: st.cid, reason: 'decline' })
    this.finish('decline')
  }

  hangup() {
    const st = this.state
    if (!st) return
    if (st.phase === 'failed' || st.phase === 'ended') return this.set(null)
    void this.send(st.peer, { t: 'call-end', cid: st.cid, reason: 'hangup' })
    this.finish('hangup')
  }

  /** Dopo un fallimento della connessione diretta: nuova chiamata con server STUN. */
  retryWithStun() {
    const st = this.state
    if (!st || st.phase !== 'failed' || st.dir !== 'out' || st.stun) return
    const { peer, video } = st
    this.set(null)
    void this.start(peer, video, true)
  }

  dismiss() {
    if (this.state && (this.state.phase === 'failed' || this.state.phase === 'ended')) this.set(null)
  }

  toggleMute() {
    const st = this.state
    if (!st?.local) return
    const muted = !st.muted
    st.local.getAudioTracks().forEach((t) => (t.enabled = !muted))
    this.set({ muted })
  }

  toggleCamera() {
    const st = this.state
    if (!st?.local || !st.video) return
    const camOff = !st.camOff
    st.local.getVideoTracks().forEach((t) => (t.enabled = !camOff))
    this.set({ camOff })
  }

  /** Fotocamera anteriore / posteriore. */
  async flipCamera() {
    const st = this.state
    if (!st?.local || !st.video || !this.pc) return
    const facing = st.facing === 'user' ? 'environment' : 'user'
    try {
      const fresh = await navigator.mediaDevices.getUserMedia({ video: { facingMode: facing } })
      const track = fresh.getVideoTracks()[0]
      const sender = this.pc.getSenders().find((s) => s.track?.kind === 'video')
      await sender?.replaceTrack(track)
      st.local.getVideoTracks().forEach((t) => {
        st.local!.removeTrack(t)
        t.stop()
      })
      track.enabled = !st.camOff
      st.local.addTrack(track)
      this.adapter?.reapply()
      this.set({ facing, local: new MediaStream(st.local.getTracks()) })
    } catch {
      /* fotocamera non disponibile: si resta su quella attuale */
    }
  }

  /**
   * Cambio di microfono, fotocamera o altoparlante. La scelta resta salvata; se c'è una chiamata
   * in corso la nuova traccia sostituisce la vecchia senza rinegoziare (replaceTrack).
   */
  async setDevice(kind: DeviceKind, id: string | undefined) {
    setDevicePref(kind, id)
    const st = this.state
    if (kind === 'speaker' || !st?.local || !this.pc) return // l'altoparlante lo applica l'interfaccia
    if (kind === 'cam' && !st.video) return
    const media = kind === 'mic' ? 'audio' : 'video'
    try {
      const track = await freshTrack(media, id, st.facing)
      const cur = this.state
      if (!cur?.local || cur.cid !== st.cid || !this.pc) return track.stop()
      await this.pc.getSenders().find((s) => s.track?.kind === media)?.replaceTrack(track)
      const old = media === 'audio' ? cur.local.getAudioTracks() : cur.local.getVideoTracks()
      old.forEach((t) => (cur.local!.removeTrack(t), t.stop()))
      track.enabled = media === 'audio' ? !cur.muted : !cur.camOff
      cur.local.addTrack(track)
      if (media === 'video') this.adapter?.reapply()
      this.set({ local: new MediaStream(cur.local.getTracks()) })
    } catch {
      /* dispositivo non disponibile: si resta su quello attuale */
    }
  }

  /** Chat chiusa, persona bloccata o disattivazione: si chiude la chiamata con quella persona. */
  endWith(peer: string) {
    if (this.state?.peer === peer) this.hangup()
  }

  // --- messaggi in arrivo (solo da chat attive) ---
  onPayload(from: string, p: Extract<Payload, { t: 'call' | 'call-ans' | 'call-end' }>) {
    const st = this.state
    if (p.t === 'call') {
      if (this.busy) {
        if (st?.cid !== p.cid) void this.send(from, { t: 'call-end', cid: p.cid, reason: 'busy' })
        return
      }
      clearTimeout(this.closeTimer)
      this.offerSdp = p.sdp
      this.state = null
      this.set({
        cid: p.cid, peer: from, video: p.video, dir: 'in', stun: p.stun, phase: 'incoming',
        muted: false, camOff: false, facing: 'user',
      })
      try {
        navigator.vibrate?.([300, 200, 300, 200, 300])
      } catch {
        /* non supportato */
      }
      clearTimeout(this.timer)
      this.timer = setTimeout(() => this.state?.cid === p.cid && this.state.phase === 'incoming' && this.finish('timeout'), CALL_RING_MS)
      return
    }
    if (!st || st.cid !== p.cid || st.peer !== from) return
    if (p.t === 'call-ans') {
      if (st.dir !== 'out' || st.phase !== 'outgoing' || !this.pc) return
      this.set({ phase: 'connecting' })
      this.pc
        .setRemoteDescription({ type: 'answer', sdp: p.sdp })
        .then(() => this.armConnectTimeout())
        .catch(() => this.fail('unreachable'))
      return
    }
    if (p.t === 'call-end') {
      if (p.reason === 'failed' && st.phase !== 'active') {
        this.cleanup()
        this.set({ phase: 'failed', reason: 'unreachable', local: undefined, remote: undefined })
      } else {
        this.finish(p.reason)
      }
    }
  }
}
