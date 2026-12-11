import { CALL_CONNECT_MS, CALL_GATHER_MS, CALL_GATHER_STUN_MS, CALL_RING_MS } from './config'
import type { CallEndReason, Payload } from './protocol'
import { VideoAdapter, type VideoQuality } from './adapt'
import { e2eeConfig, MediaCrypt, mediaE2ee, newMediaKey, preferVp8 } from './e2ee'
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
  /** Fotogrammi cifrati anche da noi (sopra DTLS): resistente ai computer quantistici. */
  e2ee?: boolean
  /** Sto condividendo lo schermo. */
  screen?: boolean
  /** L'altra persona sta condividendo lo schermo. */
  remoteScreen?: boolean
}

/** Condivisione schermo: c'è sui computer; i browser di telefono di solito non la offrono. */
export const canShareScreen = () => typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getDisplayMedia

/** Schermo da condividere: nitido più che fluido (testo leggibile). */
export async function getScreenTrack(): Promise<MediaStreamTrack> {
  const s = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 15, max: 30 } }, audio: false })
  const track = s.getVideoTracks()[0]
  if (!track) throw new Error('no screen')
  try {
    track.contentHint = 'detail'
  } catch {
    /* non supportato */
  }
  return track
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
  private screenTrack: MediaStreamTrack | null = null
  /** Chiavi dei fotogrammi: la mia (ciò che mando) e quella dell'altra persona (vedi e2ee.ts). */
  private myKey: string | undefined
  private peerKey: string | undefined
  private crypt: MediaCrypt | null = null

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
    const pc = new RTCPeerConnection({ iceServers: stun ? pickStun(this.stunList()) : [], ...e2eeConfig() })
    if (this.state?.video) {
      this.adapter = new VideoAdapter(pc, ({ quality, kbps }) => {
        const st = this.state
        if (st && (st.quality !== quality || st.kbps !== kbps)) this.set({ quality, kbps })
      })
    }
    pc.ontrack = (e) => {
      // Audio e video (o schermo) possono arrivare come tracce separate: un unico flusso.
      const prev = this.state?.remote?.getTracks().filter((t) => t.kind !== e.track.kind) ?? []
      this.set({ remote: new MediaStream([...prev, e.track]) })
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
    this.screenTrack?.stop()
    this.screenTrack = null
    this.adapter?.stop()
    this.adapter = null
    this.pc?.close()
    this.pc = null
    this.crypt?.close()
    this.crypt = null
    this.offerSdp = null
  }

  /** Errore di connessione: si chiude e si informa l'altra persona; resta visibile per riprovare. */
  private fail(reason: CallState['reason'], error?: string) {
    const st = this.state
    if (!st || st.phase === 'ended' || st.phase === 'failed') return
    // Il collegamento diretto non riesce: si passa da soli a STUN, senza chiedere nulla.
    if (reason === 'unreachable' && !st.stun && st.phase === 'connecting') return this.autoStun()
    void this.send(st.peer, { t: 'call-end', cid: st.cid, reason: 'failed' })
    this.cleanup()
    this.set({ phase: 'failed', reason, error, local: undefined, remote: undefined })
  }

  /**
   * Passaggio automatico a STUN. Chi chiama rifà la chiamata con STUN indicando quella fallita
   * (`re`); chi risponde aspetta quel nuovo tentativo e lo accetta da solo.
   */
  private autoStun() {
    const st = this.state
    if (!st) return
    this.cleanup()
    this.set({ stun: true, phase: 'connecting', local: undefined, remote: undefined, remoteScreen: false, screen: false })
    if (st.dir === 'out') return void this.start(st.peer, st.video, true, st.cid)
    clearTimeout(this.timer)
    this.timer = setTimeout(() => {
      const cur = this.state
      if (cur?.cid === st.cid && cur.phase === 'connecting') this.fail('unreachable')
    }, CALL_CONNECT_MS)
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
  async start(peer: string, video: boolean, stun = false, re?: string) {
    if (this.busy && !re) return
    clearTimeout(this.closeTimer)
    const cid = randomHex(8)
    const keep = re ? { muted: this.state?.muted ?? false, camOff: this.state?.camOff ?? false } : { muted: false, camOff: false }
    this.state = null
    this.set({ cid, peer, video, dir: 'out', stun, phase: re ? 'connecting' : 'outgoing', facing: 'user', ...keep })
    let local: MediaStream
    try {
      local = await getMedia(video, 'user')
    } catch (e) {
      this.cleanup()
      this.set({ phase: 'failed', reason: 'media', error: (e as Error).message })
      return
    }
    if (this.getState()?.cid !== cid) return local.getTracks().forEach((t) => t.stop())
    this.applyMute(local)
    this.set({ local })
    this.myKey = newMediaKey()
    this.peerKey = undefined
    const pc = this.createPc(stun)
    local.getTracks().forEach((t) => pc.addTrack(t, local))
    // Chiamata solo voce: un canale video vuoto fin dall'inizio, per poter condividere lo schermo senza rinegoziare.
    if (!video) pc.addTransceiver('video', { direction: 'sendrecv' })
    if (this.myKey) {
      preferVp8(pc)
      this.crypt = new MediaCrypt(pc) // le chiavi arrivano con la risposta
    }
    await pc.setLocalDescription(await pc.createOffer())
    const sdp = await gather(pc, stun ? CALL_GATHER_STUN_MS : CALL_GATHER_MS)
    if (this.getState()?.cid !== cid) return
    const ok = await this.send(peer, { t: 'call', cid, video, stun, sdp, ...(re ? { re } : {}), ...(this.myKey ? { k: this.myKey } : {}) })
    if (!ok) return this.fail('unreachable')
    if (re) return this.armConnectTimeout() // l'altra persona aveva già risposto: niente squillo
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
    this.applyMute(local)
    this.set({ local })
    // Cifratura dei fotogrammi solo se la sappiamo fare entrambi.
    this.myKey = this.peerKey && mediaE2ee() ? newMediaKey() : undefined
    const pc = this.createPc(stun)
    await pc.setRemoteDescription({ type: 'offer', sdp: this.offerSdp })
    local.getTracks().forEach((t) => pc.addTrack(t, local))
    // Canale video vuoto di una chiamata solo voce: lo si apre anche in uscita (schermo).
    for (const t of pc.getTransceivers()) if (t.receiver.track.kind === 'video' && !t.sender.track) t.direction = 'sendrecv'
    if (this.myKey) {
      preferVp8(pc)
      this.crypt = new MediaCrypt(pc)
      this.crypt.setKeys(this.myKey, this.peerKey)
      this.set({ e2ee: true })
    }
    await pc.setLocalDescription(await pc.createAnswer())
    const sdp = await gather(pc, stun ? CALL_GATHER_STUN_MS : CALL_GATHER_MS)
    if (this.getState()?.cid !== cid) return
    if (!(await this.send(peer, { t: 'call-ans', cid, sdp, ...(this.myKey ? { k: this.myKey } : {}) }))) return this.fail('unreachable')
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

  /** Microfono e fotocamera come li aveva lasciati la persona (anche dopo il passaggio a STUN). */
  private applyMute(local: MediaStream) {
    const st = this.state
    local.getAudioTracks().forEach((t) => (t.enabled = !st?.muted))
    local.getVideoTracks().forEach((t) => (t.enabled = !st?.camOff))
  }

  private videoSender() {
    return this.pc?.getTransceivers().find((t) => t.receiver.track.kind === 'video' && t.currentDirection !== 'recvonly' && t.currentDirection !== 'inactive')?.sender
  }

  /** La condivisione schermo è possibile in questa chiamata (serve un canale video in uscita). */
  get screenAvailable() {
    return canShareScreen() && this.state?.phase === 'active' && !!this.videoSender()
  }

  /** Condivido lo schermo al posto della fotocamera (o del nulla, in una chiamata solo voce). */
  async startScreen() {
    const st = this.state
    const sender = this.videoSender()
    if (!st || st.phase !== 'active' || st.screen || !sender) return
    let track: MediaStreamTrack
    try {
      track = await getScreenTrack()
    } catch {
      return // annullato o non consentito
    }
    const cur = this.state
    if (!cur || cur.cid !== st.cid || cur.phase !== 'active') return track.stop()
    await sender.replaceTrack(track).catch(() => {})
    this.screenTrack = track
    track.onended = () => this.stopScreen() // "Interrompi condivisione" del browser
    this.adapter?.reapply()
    this.set({ screen: true })
    void this.send(cur.peer, { t: 'call-scr', cid: cur.cid, on: true })
  }

  async stopScreen() {
    const st = this.state
    if (!st?.screen) return
    const track = this.screenTrack
    this.screenTrack = null
    const cam = st.local?.getVideoTracks()[0] ?? null
    await this.videoSender()?.replaceTrack(cam).catch(() => {})
    track?.stop()
    this.adapter?.reapply()
    this.set({ screen: false })
    void this.send(st.peer, { t: 'call-scr', cid: st.cid, on: false })
  }

  /** Fotocamera anteriore / posteriore. */
  async flipCamera() {
    const st = this.state
    if (!st?.local || !st.video || !this.pc) return
    const facing = st.facing === 'user' ? 'environment' : 'user'
    try {
      const fresh = await navigator.mediaDevices.getUserMedia({ video: { facingMode: facing } })
      const track = fresh.getVideoTracks()[0]
      if (!this.screenTrack) await this.videoSender()?.replaceTrack(track)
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
      if (media === 'audio') await this.pc.getSenders().find((s) => s.track?.kind === 'audio')?.replaceTrack(track)
      else if (!this.screenTrack) await this.videoSender()?.replaceTrack(track)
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
  onPayload(from: string, p: Extract<Payload, { t: 'call' | 'call-ans' | 'call-end' | 'call-scr' }>) {
    const st = this.state
    if (p.t === 'call' && p.re && st && st.cid === p.re && st.peer === from && st.dir === 'in' && st.phase === 'connecting') {
      // Nuovo tentativo con STUN della chiamata che ho già accettato: si accetta da soli.
      this.cleanup()
      this.offerSdp = p.sdp
      this.peerKey = p.k
      this.set({ cid: p.cid, stun: true, phase: 'incoming', local: undefined, remote: undefined })
      return void this.accept()
    }
    if (p.t === 'call') {
      if (this.busy) {
        if (st?.cid !== p.cid) void this.send(from, { t: 'call-end', cid: p.cid, reason: 'busy' })
        return
      }
      clearTimeout(this.closeTimer)
      this.offerSdp = p.sdp
      this.peerKey = p.k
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
    if (p.t === 'call-scr') {
      if (st.phase === 'active' || st.phase === 'connecting') this.set({ remoteScreen: p.on })
      return
    }
    if (p.t === 'call-ans') {
      // Risposta alla chiamata, o al nuovo tentativo con STUN (già in "connecting").
      if (st.dir !== 'out' || !this.pc || this.pc.signalingState !== 'have-local-offer') return
      if (st.phase !== 'outgoing' && st.phase !== 'connecting') return
      this.peerKey = p.k
      this.crypt?.setKeys(this.myKey, this.peerKey) // senza la sua chiave: fotogrammi come prima
      this.set({ phase: 'connecting', e2ee: !!(this.myKey && this.peerKey) })
      this.pc
        .setRemoteDescription({ type: 'answer', sdp: p.sdp })
        .then(() => this.armConnectTimeout())
        .catch(() => this.fail('unreachable'))
      return
    }
    if (p.t === 'call-end') {
      if (p.reason === 'failed' && st.phase === 'connecting' && !st.stun) {
        this.autoStun()
      } else if (p.reason === 'failed' && st.phase !== 'active') {
        this.cleanup()
        this.set({ phase: 'failed', reason: 'unreachable', local: undefined, remote: undefined })
      } else {
        this.finish(p.reason)
      }
    }
  }
}
