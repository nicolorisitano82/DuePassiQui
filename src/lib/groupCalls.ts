import { CALL_CONNECT_MS, CALL_GATHER_MS, CALL_GATHER_STUN_MS, CALL_RING_MS } from './config'
import { gather, getScreenTrack, pickStun } from './calls'
import type { Payload } from './protocol'
import { freshTrack, getUserMediaPreferred, setDevicePref, type DeviceKind } from './media'
import { VideoAdapter } from './adapt'
import { e2eeConfig, MediaCrypt, mediaE2ee, newMediaKey, preferVp8 } from './e2ee'

/** Video solo fino a 4 persone: ognuno invia una copia del proprio video a ciascuno degli altri. */
export const GROUP_VIDEO_MAX = 4

/**
 * Chiamate di gruppo audio, e video fino a 4 persone, senza alcun server multimediale.
 *
 * Video: ogni collegamento negozia fin dall'inizio anche un canale video (vuoto finché la
 * fotocamera è spenta), così accenderla o spegnerla è solo un cambio di traccia (replaceTrack),
 * senza rinegoziare. Chi accende o spegne lo dice agli altri (`gc-cam`).
 *
 * Maglia completa: ogni partecipante ha un collegamento WebRTC diretto con ciascuno degli altri
 * (con 4 persone, 3 collegamenti a testa). Audio cifrato punto a punto (DTLS-SRTP).
 *
 *  - Chi è in chiamata lo annuncia a tutti i membri (`gc-in`). Chi riceve l'annuncio mentre è
 *    già in chiamata risponde con il proprio `gc-in` (una volta sola): così chi entra scopre
 *    tutti i presenti senza uno stato centrale.
 *  - Per ogni coppia offre chi ha la chiave minore: entrambi lo calcolano allo stesso modo,
 *    niente offerte incrociate.
 *  - Come nelle chiamate a due: prima collegamento diretto senza server ICE; per una coppia che
 *    non si collega si può riprovare con STUN (vede solo gli IP); mai TURN.
 *  - Offerta e risposta (SDP completi) viaggiano nella chat di gruppo cifrata (NIP-17).
 */

export type LinkState = 'connecting' | 'connected' | 'failed'

export type Link = {
  state: LinkState
  stun: boolean
  stream?: MediaStream
  /** Fotocamera dell'altra persona accesa. */
  cam?: boolean
  /** L'altra persona condivide lo schermo. */
  screen?: boolean
}

export type GroupCallState = {
  gid: string
  cid: string
  /** ringing: qualcuno ha avviato la chiamata e non sei ancora entrato. */
  phase: 'ringing' | 'joining' | 'joined' | 'failed'
  startedBy: string
  /** Altri partecipanti noti (chi ha annunciato di essere dentro). */
  present: string[]
  links: Record<string, Link>
  speaking: string[]
  local?: MediaStream
  muted: boolean
  /** La mia fotocamera è accesa. */
  camOn?: boolean
  /** Sto condividendo lo schermo. */
  screenOn?: boolean
  /** Fotocamera spenta da sola perché si è superato il limite di persone per il video. */
  camLimited?: boolean
  minimized: boolean
  error?: 'media'
  joinedAt?: number
}

/** Chiamata in corso in un gruppo in cui non sei (per la barra "Entra"). */
type Known = { cid: string; present: Set<string>; at: number; startedBy: string }

type Send = (to: string, p: Payload) => Promise<boolean>

export type GroupCallsDeps = {
  send: Send
  me: () => string | null
  /** Altri membri del gruppo (esclusi quelli bloccati); vuoto se il gruppo non c'è. */
  members: (gid: string) => string[]
  stunList: () => string[]
  /** Una chiamata a due è in corso: non si entra in una di gruppo. */
  busy: () => boolean
}

const randomHex = (bytes: number) =>
  Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (b) => b.toString(16).padStart(2, '0')).join('')

/** Chi è presente ripete l'annuncio a chi non è entrato, così la barra "Entra" resta aggiornata. */
const REANNOUNCE_MS = 60_000
/** Senza annunci per questo tempo, una chiamata di cui non fai parte si considera finita. */
const KNOWN_TTL_MS = 150_000

export class GroupCalls {
  private state: GroupCallState | null = null
  private listeners = new Set<() => void>()
  private known = new Map<string, Known>()
  private pcs = new Map<string, RTCPeerConnection>()
  private adapters = new Map<string, VideoAdapter>()
  /** Flusso ricevuto da ciascuno: audio e (se c'è) video insieme. */
  private remote = new Map<string, MediaStream>()
  private camTrack: MediaStreamTrack | null = null
  private screenTrack: MediaStreamTrack | null = null
  /** Video in uscita: lo schermo, se lo condivido, altrimenti la fotocamera. */
  private outVideo() {
    return this.screenTrack ?? this.camTrack
  }
  /** Messaggio "video acceso/spento" per gli altri. */
  private camMsg(st: GroupCallState): Payload {
    return { t: 'gc-cam', gid: st.gid, cid: st.cid, on: !!(st.camOn || st.screenOn), ...(st.screenOn ? { scr: true } : {}) }
  }
  private timers = new Map<string, ReturnType<typeof setTimeout>>()
  private ringTimer: ReturnType<typeof setTimeout> | undefined
  private announceTimer: ReturnType<typeof setInterval> | undefined
  private meter: { ctx: AudioContext; nodes: Map<string, AnalyserNode>; timer: ReturnType<typeof setInterval> } | null = null
  private d: GroupCallsDeps

  constructor(deps: GroupCallsDeps) {
    this.d = deps
  }

  // --- store per React ---
  subscribe = (fn: () => void) => {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }
  getState = () => this.state
  /** Cambia a ogni aggiornamento, anche delle chiamate a cui non partecipi (barra "Entra"). */
  private rev = 0
  getRev = () => this.rev
  private emit() {
    this.rev++
    this.listeners.forEach((f) => f())
  }
  private set(patch: Partial<GroupCallState> | null) {
    this.state = patch === null ? null : ({ ...(this.state as GroupCallState), ...patch } as GroupCallState)
    this.emit()
  }

  /** Sei dentro (o stai entrando in) una chiamata di gruppo. */
  get inCall() {
    return this.state?.phase === 'joined' || this.state?.phase === 'joining'
  }

  /** Chiamata in corso in un gruppo: chi c'è (per la barra nella chat). */
  running(gid: string): { cid: string; present: string[] } | null {
    if (this.state?.gid === gid && this.inCall) return { cid: this.state.cid, present: this.state.present }
    const k = this.known.get(gid)
    if (!k || !k.present.size || Date.now() - k.at > KNOWN_TTL_MS) return null
    return { cid: k.cid, present: [...k.present] }
  }

  // --- azioni ---

  /** Avvia una chiamata nel gruppo, o entra in quella in corso. */
  async join(gid: string, video = false) {
    if (this.inCall || this.d.busy()) return
    const known = this.running(gid)
    const cid = known?.cid ?? randomHex(8)
    const present = known?.present ?? []
    const startedBy = this.known.get(gid)?.startedBy ?? this.d.me() ?? ''
    clearTimeout(this.ringTimer)
    this.state = null
    this.set({ gid, cid, phase: 'joining', startedBy, present, links: {}, speaking: [], muted: false, minimized: false })
    let local: MediaStream
    try {
      // Video solo se nella chiamata c'è posto (me compreso, al massimo 4).
      const withVideo = video && present.length + 1 <= GROUP_VIDEO_MAX
      local = await getUserMediaPreferred(true, withVideo ? 'user' : false)
    } catch {
      this.set({ phase: 'failed', error: 'media' })
      return
    }
    if (this.getState()?.cid !== cid) return local.getTracks().forEach((t) => t.stop())
    this.camTrack = local.getVideoTracks()[0] ?? null
    this.set({ phase: 'joined', local, joinedAt: Date.now(), camOn: !!this.camTrack })
    this.known.delete(gid)
    this.startMeter()
    this.meterAdd(this.d.me() ?? 'me', local)
    // Annuncio a tutti i membri; con chi è già dentro si collega subito chi ha la chiave minore.
    for (const pk of this.d.members(gid)) void this.d.send(pk, { t: 'gc-in', gid, cid, stun: false })
    // Compresi quelli annunciati mentre si attivava il microfono.
    for (const pk of this.getState()?.present ?? []) if (this.iOffer(pk)) void this.offer(pk, false)
    this.announceTimer = setInterval(() => this.reannounce(), REANNOUNCE_MS)
  }

  /** Esco dalla chiamata (gli altri restano collegati tra loro). */
  leave() {
    const st = this.state
    if (!st) return
    if (st.phase === 'joined' || st.phase === 'joining') {
      for (const pk of this.d.members(st.gid)) void this.d.send(pk, { t: 'gc-out', gid: st.gid, cid: st.cid })
      // Gli altri restano: la chiamata continua a esistere per la barra "Entra".
      if (st.present.length) this.known.set(st.gid, { cid: st.cid, present: new Set(st.present), at: Date.now(), startedBy: st.startedBy })
    }
    this.teardown()
    this.set(null)
  }

  /** Ignoro lo squillo: la chiamata resta raggiungibile dalla chat del gruppo. */
  dismiss() {
    if (this.state?.phase === 'ringing' || this.state?.phase === 'failed') {
      clearTimeout(this.ringTimer)
      this.set(null)
    }
  }

  /** Cambio di microfono (o altoparlante, applicato dall'interfaccia) durante la chiamata. */
  async setDevice(kind: DeviceKind, id: string | undefined) {
    setDevicePref(kind, id)
    const st = this.state
    if (kind !== 'mic' || !st?.local) return
    try {
      const track = await freshTrack('audio', id)
      const cur = this.state
      if (!cur?.local || cur.cid !== st.cid) return track.stop()
      track.enabled = !cur.muted
      await Promise.all([...this.pcs.values()].map((pc) => pc.getSenders().find((s) => s.track?.kind === 'audio')?.replaceTrack(track)))
      cur.local.getAudioTracks().forEach((t) => (cur.local!.removeTrack(t), t.stop()))
      cur.local.addTrack(track)
      const local = new MediaStream(cur.local.getTracks())
      this.meterAdd(this.d.me() ?? 'me', local)
      this.set({ local })
    } catch {
      /* microfono non disponibile: si resta su quello attuale */
    }
  }

  toggleMute() {
    const st = this.state
    if (!st?.local) return
    const muted = !st.muted
    st.local.getAudioTracks().forEach((t) => (t.enabled = !muted))
    this.set({ muted })
  }

  /** Partecipanti in chiamata, me compreso. */
  private count() {
    return (this.state?.present.length ?? 0) + 1
  }

  /** Fotocamera accesa / spenta per tutti i collegamenti, senza rinegoziare. */
  async setCamera(on: boolean) {
    const st = this.state
    if (!st?.local || st.phase !== 'joined' || !!st.camOn === on) return
    if (on && this.count() > GROUP_VIDEO_MAX) return
    let track: MediaStreamTrack | null = null
    if (on) {
      try {
        track = (await getUserMediaPreferred(false, 'user')).getVideoTracks()[0] ?? null
      } catch {
        return
      }
      const cur = this.state
      if (!cur?.local || cur.cid !== st.cid || !track) return track?.stop()
    }
    const cur = this.state!
    this.camTrack?.stop()
    cur.local!.getVideoTracks().forEach((t) => cur.local!.removeTrack(t))
    this.camTrack = track
    if (track) cur.local!.addTrack(track)
    if (!this.screenTrack) {
      await Promise.all([...this.pcs.values()].map((pc) => this.videoSender(pc)?.replaceTrack(track).catch(() => {})))
      this.adapters.forEach((a) => a.reapply())
    }
    this.set({ local: new MediaStream(cur.local!.getTracks()), camOn: on, camLimited: false })
    const msg = this.camMsg(this.state!)
    for (const pk of cur.present) void this.d.send(pk, msg)
  }

  /** Condivido lo schermo con tutti, al posto della fotocamera, senza rinegoziare. */
  async setScreen(on: boolean) {
    const st = this.state
    if (!st?.local || st.phase !== 'joined' || !!st.screenOn === on) return
    if (on && this.count() > GROUP_VIDEO_MAX) return
    let track: MediaStreamTrack | null = null
    if (on) {
      try {
        track = await getScreenTrack()
      } catch {
        return // annullato o non consentito
      }
      const cur = this.state
      if (!cur || cur.cid !== st.cid || cur.phase !== 'joined') return track.stop()
      track.onended = () => void this.setScreen(false) // "Interrompi condivisione" del browser
    }
    const old = this.screenTrack
    this.screenTrack = track
    const out = this.outVideo()
    await Promise.all([...this.pcs.values()].map((pc) => this.videoSender(pc)?.replaceTrack(out).catch(() => {})))
    old?.stop()
    this.adapters.forEach((a) => a.reapply())
    this.set({ screenOn: on })
    const cur = this.state!
    const msg = this.camMsg(cur)
    for (const pk of cur.present) void this.d.send(pk, msg)
  }

  private videoSender(pc: RTCPeerConnection) {
    return pc.getTransceivers().find((t) => t.receiver.track.kind === 'video')?.sender
  }

  /** Più collegamenti = più copie del video in uscita: qualità massima più bassa. */
  private updateVideoCaps() {
    const links = this.pcs.size
    this.adapters.forEach((a) => a.setTop(links <= 1 ? 1 : links === 2 ? 2 : 3))
  }

  setMinimized(minimized: boolean) {
    if (this.state) this.set({ minimized })
  }

  /** Coppie non collegate: nuovo tentativo con STUN (chi offre rifà l'offerta, l'altro lo chiede). */
  retryWithStun() {
    const st = this.state
    if (!st || st.phase !== 'joined') return
    for (const [pk, l] of Object.entries(st.links)) if (l.state === 'failed') this.stunPair(pk)
  }

  private stunPair(pk: string) {
    const st = this.state
    if (!st || st.phase !== 'joined') return
    if (this.iOffer(pk)) void this.offer(pk, true)
    else {
      this.setLink(pk, { state: 'connecting', stun: true, stream: undefined })
      this.armTimeout(pk)
      void this.d.send(pk, { t: 'gc-in', gid: st.gid, cid: st.cid, stun: true })
    }
  }

  /**
   * Una coppia non si collega. Se era il tentativo diretto si passa da soli a STUN (nessun tocco:
   * lo STUN vede solo gli indirizzi IP); se fallisce anche quello, la coppia resta "non collegata".
   */
  private failLink(pk: string) {
    const l = this.state?.links[pk]
    if (l && !l.stun) return this.stunPair(pk)
    this.setLink(pk, { state: 'failed', stream: undefined })
    this.meterRemove(pk)
  }

  /** Un membro è uscito dal gruppo (o è stato tolto, o bloccato): fuori anche dalla chiamata. */
  peerGone(gid: string, pk: string) {
    this.known.get(gid)?.present.delete(pk)
    if (this.state?.gid === gid) this.dropPeer(pk)
  }

  /** Io esco dal gruppo o mi disattivo: fuori dalla chiamata. */
  endGroup(gid: string) {
    this.known.delete(gid)
    if (this.state?.gid === gid) this.leave()
  }

  // --- coppie ---

  private iOffer(pk: string) {
    const me = this.d.me()
    return !!me && me < pk
  }

  private setLink(pk: string, patch: Partial<Link>) {
    const st = this.state
    if (!st) return
    const prev = st.links[pk] ?? { state: 'connecting', stun: false }
    this.set({ links: { ...st.links, [pk]: { ...prev, ...patch } } })
  }

  private addPresent(pk: string): boolean {
    const st = this.state
    if (!st || st.present.includes(pk)) return false
    this.set({ present: [...st.present, pk] })
    // Oltre 4 persone il video si spegne (la banda in uscita non basterebbe).
    if (st.camOn && this.count() > GROUP_VIDEO_MAX) void this.setCamera(false).then(() => this.state && this.set({ camLimited: true }))
    if (st.screenOn && this.count() > GROUP_VIDEO_MAX) void this.setScreen(false).then(() => this.state && this.set({ camLimited: true }))
    return true
  }

  private dropPeer(pk: string) {
    const st = this.state
    if (!st) return
    this.closePc(pk)
    const links = { ...st.links }
    delete links[pk]
    this.set({ present: st.present.filter((x) => x !== pk), links, speaking: st.speaking.filter((x) => x !== pk) })
  }

  private closePc(pk: string) {
    clearTimeout(this.timers.get(pk))
    this.timers.delete(pk)
    this.pcs.get(pk)?.close()
    this.pcs.delete(pk)
    this.crypts.get(pk)?.close()
    this.crypts.delete(pk)
    this.adapters.get(pk)?.stop()
    this.adapters.delete(pk)
    this.remote.delete(pk)
    this.meterRemove(pk)
    this.updateVideoCaps()
  }

  private armTimeout(pk: string) {
    clearTimeout(this.timers.get(pk))
    this.timers.set(
      pk,
      setTimeout(() => {
        if (this.state?.links[pk]?.state === 'connecting') {
          this.pcs.get(pk)?.close()
          this.pcs.delete(pk)
          this.failLink(pk)
        }
      }, CALL_CONNECT_MS),
    )
  }

  /**
   * `offerer`: chi offre crea anche il canale video (con o senza fotocamera). Chi risponde lo
   * trova nell'offerta e lo attiva in `answer`.
   */
  /** Chiave dei miei fotogrammi in questa chiamata (la stessa per tutti) e quelle degli altri (vedi e2ee.ts). */
  private myKey: string | undefined
  private peerKeys = new Map<string, string>()
  private crypts = new Map<string, MediaCrypt>()
  private mediaKey() {
    return (this.myKey ??= newMediaKey())
  }

  private createPc(pk: string, stun: boolean, offerer: boolean) {
    this.closePc(pk)
    const st = this.state!
    const pc = new RTCPeerConnection({ iceServers: stun ? pickStun(this.d.stunList()) : [], ...e2eeConfig() })
    st.local?.getAudioTracks().forEach((t) => pc.addTrack(t, st.local!))
    if (offerer) pc.addTransceiver(this.outVideo() ?? 'video', { direction: 'sendrecv', streams: st.local ? [st.local] : [] })
    // Cifratura dei fotogrammi montata subito, prima di offerta e risposta (vedi e2ee.ts).
    if (this.mediaKey()) {
      if (offerer) preferVp8(pc)
      this.crypts.set(pk, new MediaCrypt(pc))
    }
    pc.ontrack = (e) => {
      // Audio e video arrivano come tracce separate: si tengono in un unico flusso per persona.
      let stream = this.remote.get(pk)
      if (!stream) this.remote.set(pk, (stream = new MediaStream()))
      stream.getTracks().filter((t) => t.kind === e.track.kind).forEach((t) => stream!.removeTrack(t))
      stream.addTrack(e.track)
      const fresh = new MediaStream(stream.getTracks())
      this.remote.set(pk, fresh)
      if (e.track.kind === 'video') {
        // Ripiego se `gc-cam` arriva in ritardo: i primi fotogrammi dicono che la fotocamera è accesa.
        e.track.onunmute = () => this.setLink(pk, { cam: true })
        this.setLink(pk, { stream: fresh })
      } else {
        this.setLink(pk, { stream: fresh })
        this.meterAdd(pk, fresh)
      }
    }
    const adapter = new VideoAdapter(pc, () => {})
    this.adapters.set(pk, adapter)
    pc.onconnectionstatechange = () => {
      if (this.pcs.get(pk) !== pc) return
      const s = pc.connectionState
      if (s === 'connected') {
        clearTimeout(this.timers.get(pk))
        this.setLink(pk, { state: 'connected' })
        adapter.start()
        // Chi arriva deve sapere che la mia fotocamera è già accesa.
        const cur = this.state
        if (cur?.camOn || cur?.screenOn) void this.d.send(pk, this.camMsg(cur))
      } else if (s === 'failed') {
        this.failLink(pk)
        this.meterRemove(pk)
      } else if (s === 'disconnected') {
        clearTimeout(this.timers.get(pk))
        this.timers.set(
          pk,
          setTimeout(() => pc.connectionState !== 'connected' && this.dropPeer(pk), 8_000),
        )
      }
    }
    this.pcs.set(pk, pc)
    this.updateVideoCaps()
    this.setLink(pk, { state: 'connecting', stun, stream: undefined, cam: false })
    this.armTimeout(pk)
    return pc
  }

  private async offer(pk: string, stun: boolean) {
    const st = this.state
    if (!st || st.phase !== 'joined') return
    const { gid, cid } = st
    const pc = this.createPc(pk, stun, true)
    const k = this.myKey
    await pc.setLocalDescription(await pc.createOffer())
    const sdp = await gather(pc, stun ? CALL_GATHER_STUN_MS : CALL_GATHER_MS)
    if (this.pcs.get(pk) !== pc || this.state?.cid !== cid) return
    if (!(await this.d.send(pk, { t: 'gc-offer', gid, cid, sdp, stun, ...(k ? { k } : {}) }))) this.setLink(pk, { state: 'failed' })
  }

  private async answer(pk: string, sdp: string, stun: boolean) {
    const st = this.state
    if (!st || st.phase !== 'joined') return
    const { gid, cid } = st
    const pc = this.createPc(pk, stun, false)
    try {
      await pc.setRemoteDescription({ type: 'offer', sdp })
      // Cifratura dei fotogrammi (solo se la sappiamo fare entrambi; altrimenti passano come prima),
      // montata prima di mettere la fotocamera sul canale video: dopo, Chrome non la applica.
      const c = this.crypts.get(pk)
      c?.attach()
      if (c && this.peerKeys.has(pk)) preferVp8(pc)
      c?.setKeys(this.myKey, this.peerKeys.get(pk))
      // Canale video dell'offerta (assente con versioni vecchie dell'app): lo si usa anche per inviare.
      const v = pc.getTransceivers().find((t) => t.receiver.track.kind === 'video')
      if (v) {
        v.direction = 'sendrecv'
        const out = this.outVideo()
        if (out) await v.sender.replaceTrack(out)
        if (st.local) v.sender.setStreams?.(st.local)
      }
      await pc.setLocalDescription(await pc.createAnswer())
    } catch {
      return this.setLink(pk, { state: 'failed' })
    }
    const ans = await gather(pc, stun ? CALL_GATHER_STUN_MS : CALL_GATHER_MS)
    if (this.pcs.get(pk) !== pc || this.state?.cid !== cid) return
    const k = this.peerKeys.has(pk) ? this.myKey : undefined
    if (!(await this.d.send(pk, { t: 'gc-ans', gid, cid, sdp: ans, ...(k ? { k } : {}) }))) this.setLink(pk, { state: 'failed' })
  }

  private reannounce() {
    const st = this.state
    if (!st || st.phase !== 'joined') return
    const inside = new Set(st.present)
    for (const pk of this.d.members(st.gid)) {
      if (!inside.has(pk)) void this.d.send(pk, { t: 'gc-in', gid: st.gid, cid: st.cid, stun: false })
    }
  }

  private teardown() {
    this.myKey = undefined
    this.peerKeys.clear()
    clearTimeout(this.ringTimer)
    clearInterval(this.announceTimer)
    for (const pk of [...this.pcs.keys()]) this.closePc(pk)
    this.state?.local?.getTracks().forEach((t) => t.stop())
    this.camTrack?.stop()
    this.camTrack = null
    this.screenTrack?.stop()
    this.screenTrack = null
    this.stopMeter()
  }

  // --- chi sta parlando (analisi locale del volume, niente server) ---

  private startMeter() {
    if (this.meter) return
    try {
      const ctx = new AudioContext()
      const nodes = new Map<string, AnalyserNode>()
      const buf = new Uint8Array(512)
      const timer = setInterval(() => {
        const st = this.state
        if (!st) return
        const me = this.d.me()
        const speaking: string[] = []
        for (const [pk, a] of nodes) {
          if (pk === me && st.muted) continue
          a.getByteTimeDomainData(buf)
          let sum = 0
          for (const v of buf) sum += (v - 128) * (v - 128)
          if (Math.sqrt(sum / buf.length) > 6) speaking.push(pk)
        }
        if (speaking.join() !== st.speaking.join()) this.set({ speaking })
      }, 250)
      this.meter = { ctx, nodes, timer }
    } catch {
      /* AudioContext non disponibile: niente indicatore */
    }
  }

  private meterAdd(pk: string, stream: MediaStream) {
    const m = this.meter
    if (!m || !stream.getAudioTracks().length) return
    this.meterRemove(pk)
    try {
      const a = m.ctx.createAnalyser()
      a.fftSize = 512
      m.ctx.createMediaStreamSource(stream).connect(a) // solo analisi: l'audio si ascolta dagli elementi <audio>
      m.nodes.set(pk, a)
      void m.ctx.resume().catch(() => {})
    } catch {
      /* ignora */
    }
  }

  private meterRemove(pk: string) {
    const a = this.meter?.nodes.get(pk)
    if (!a) return
    a.disconnect()
    this.meter!.nodes.delete(pk)
  }

  private stopMeter() {
    if (!this.meter) return
    clearInterval(this.meter.timer)
    void this.meter.ctx.close().catch(() => {})
    this.meter = null
  }

  // --- messaggi in arrivo (solo da membri del gruppo, nelle chat di gruppo attive) ---

  onPayload(gid: string, from: string, p: Extract<Payload, { t: 'gc-in' | 'gc-out' | 'gc-offer' | 'gc-ans' | 'gc-cam' }>) {
    const st = this.state
    const mine = st && st.gid === gid && st.cid === p.cid && st.phase === 'joined'

    if (p.t === 'gc-in') {
      if (mine) {
        const isNew = this.addPresent(from)
        // Chi arriva non sa che ci sono: glielo dico (una volta sola, niente rimbalzi).
        if (isNew) void this.d.send(from, { t: 'gc-in', gid, cid: p.cid, stun: false })
        const link = st.links[from]
        // Nuova coppia, o richiesta di ricollegarsi (es. con STUN): offre chi ha la chiave minore.
        // Richiesta di STUN: si rifà l'offerta, a meno che non stia già tentando con STUN (passaggio automatico da entrambi i lati).
        if (this.iOffer(from) && (isNew || !link || link.state === 'failed' || (p.stun && !link.stun))) void this.offer(from, p.stun || !!link?.stun)
        return
      }
      if (st?.gid === gid && st.phase === 'joining') {
        this.addPresent(from)
        return
      }
      // Chiamata a cui non partecipo: la tengo a mente per la barra "Entra".
      const k = this.known.get(gid)
      if (k && k.cid === p.cid) {
        k.present.add(from)
        k.at = Date.now()
        this.emit()
        return
      }
      this.known.set(gid, { cid: p.cid, present: new Set([from]), at: Date.now(), startedBy: from })
      // Nuova chiamata: squilla (se non sono già impegnato).
      if (!this.state && !this.d.busy()) {
        this.set({ gid, cid: p.cid, phase: 'ringing', startedBy: from, present: [from], links: {}, speaking: [], muted: false, minimized: false })
        try {
          navigator.vibrate?.([300, 200, 300])
        } catch {
          /* non supportato */
        }
        clearTimeout(this.ringTimer)
        this.ringTimer = setTimeout(() => this.state?.phase === 'ringing' && this.set(null), CALL_RING_MS)
      } else this.emit()
      return
    }

    if (p.t === 'gc-out') {
      const k = this.known.get(gid)
      if (k?.cid === p.cid) {
        k.present.delete(from)
        if (!k.present.size) this.known.delete(gid)
      }
      if (st?.gid === gid && st.cid === p.cid) {
        this.dropPeer(from)
        if (st.phase === 'ringing' && !this.state?.present.length) this.set(null) // chiamata finita prima di rispondere
      } else this.emit()
      return
    }

    if (!mine) return
    if (p.t === 'gc-offer') {
      if (this.iOffer(from)) return // offre chi ha la chiave minore: offerta fuori regola
      this.addPresent(from)
      if (p.k && mediaE2ee()) this.peerKeys.set(from, p.k)
      else this.peerKeys.delete(from)
      void this.answer(from, p.sdp, p.stun)
      return
    }
    if (p.t === 'gc-cam') {
      if (st.cid === p.cid && st.links[from]) this.setLink(from, { cam: p.on, screen: !!p.scr && p.on })
      return
    }
    if (p.t === 'gc-ans') {
      const pc = this.pcs.get(from)
      if (!pc || pc.signalingState !== 'have-local-offer') return
      if (p.k) this.peerKeys.set(from, p.k)
      else this.peerKeys.delete(from)
      this.crypts.get(from)?.setKeys(this.myKey, p.k) // senza la sua chiave: fotogrammi come prima
      pc.setRemoteDescription({ type: 'answer', sdp: p.sdp }).catch(() => this.setLink(from, { state: 'failed' }))
    }
  }
}
