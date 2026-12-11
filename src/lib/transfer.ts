import type { FileEndReason, Payload } from './protocol'
import { cleanFileName } from './protocol'
import { gather, pickStun } from './calls'
import { CALL_GATHER_MS, CALL_GATHER_STUN_MS } from './config'
import { b64, unb64 } from './secret'

/**
 * Cifratura propria sopra quella di WebRTC (DTLS, a curve ellittiche): ogni pezzo è cifrato con
 * AES-256-GCM con una chiave casuale del trasferimento, passata nella richiesta (ft-req), che
 * viaggia nella chat con lo strato post-quantistico. Chi registrasse oggi il traffico e rompesse
 * domani DTLS con un computer quantistico troverebbe ancora tutto cifrato. Il nonce è (tipo,
 * lunghezza, posizione): lo stesso nonce torna solo per lo stesso pezzo dello stesso file.
 */
const TAG = 16
const KIND_DATA = 0
const KIND_MANIFEST = 1
function nonce(kind: number, len: number, pos: number) {
  const n = new Uint8Array(12)
  const v = new DataView(n.buffer)
  v.setUint32(0, ((kind & 0xff) << 24) | (len & 0xffffff))
  v.setUint32(4, Math.floor(pos / 2 ** 32))
  v.setUint32(8, pos >>> 0)
  return n
}
const aesKey = (raw: Uint8Array, use: KeyUsage[]) => crypto.subtle.importKey('raw', new Uint8Array(raw), 'AES-GCM', false, use)
const seal = async (k: CryptoKey, kind: number, pos: number, plain: ArrayBuffer) =>
  crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce(kind, plain.byteLength, pos) }, k, plain)
const unseal = async (k: CryptoKey, kind: number, pos: number, ct: ArrayBuffer) =>
  crypto.subtle.decrypt({ name: 'AES-GCM', iv: nonce(kind, ct.byteLength - TAG, pos) }, k, ct)

/**
 * File e cartelle di qualsiasi dimensione, diretti tra i dispositivi (WebRTC), mai su un server.
 *
 *  - Chi invia propone (nome, dimensione, numero di file); chi riceve accetta. Solo allora si
 *    apre la connessione.
 *  - Una cartella è un unico flusso: i file uno dopo l'altro (Blob "pigro", nulla in memoria);
 *    l'elenco (percorso e dimensione) passa sul canale diretto.
 *  - LINKS connessioni in parallelo, ognuna con il suo controllo di congestione e un canale dati:
 *    i blocchi (2–8 MB, letti dal disco al momento) vanno a turno al primo canale libero.
 *    Su ogni canale: "@posizione" (testo), poi i pezzi del blocco (binari, in ordine).
 *  - Chi riceve scrive ogni pezzo al suo posto, su disco: nel file o nella cartella scelti
 *    (computer, Chrome/Edge) oppure nello spazio privato del sito (OPFS, anche su iPhone).
 *  - Come le chiamate: prima connessione diretta, poi da sola con STUN. Mai TURN.
 *  - Cifratura di serie (DTLS); offerta e risposta viaggiano nella chat cifrata.
 */

export type FilePhase = 'offered' | 'incoming' | 'connecting' | 'transferring' | 'saving' | 'done' | 'failed' | 'declined' | 'cancelled'
export type FileEnd = 'done' | 'failed' | 'declined' | 'cancelled'
/** Un file della cartella: percorso, dimensione, posizione nel flusso. */
export type Entry = { p: string; s: number; o: number }

export type FileXfer = {
  fid: string
  peer: string
  dir: 'out' | 'in'
  name: string
  size: number
  mime: string
  /** Cartella: numero di file. */
  count?: number
  phase: FilePhase
  /** Byte arrivati (chi riceve) o partiti dal buffer del canale (chi invia). */
  done: number
  /** Velocità attuale, byte al secondo. */
  speed: number
  stun: boolean
  /** Connessioni aperte in questo momento. */
  links: number
  startedAt?: number
  endedAt?: number
  /** Chi riceve: file singolo pronto da salvare. */
  url?: string
  /** Chi riceve: cartella pronta, file da salvare uno per uno. */
  entries?: Entry[]
  /** Chi riceve: scritto direttamente nel file o nella cartella scelti sul computer. */
  saved?: boolean
  /** Motivo tecnico di un errore (spazio esaurito, scrittura…). */
  error?: string
}

export type AcceptResult = 'ok' | 'cancelled' | 'noSpace' | 'tooBig'

type Send = (to: string, p: Payload) => Promise<boolean>
type Deps = {
  send: Send
  stunList: () => string[]
  /** Fine di un trasferimento (per ricordarlo nella chat). */
  onEnd: (x: FileXfer) => void
}

const LINKS = 4
const DEFAULT_CHUNK = 64 * 1024
const MAX_CHUNK = 64 * 1024
const BLOCK_CHUNKS = 32
// Chrome rifiuta oltre 16 MB in coda su un canale: si resta ben sotto.
const HIGH_WATER = 8 * 1024 * 1024
const LOW_WATER = 2 * 1024 * 1024
const DIRECT_MS = 10_000
const STUN_MS = 25_000
/** Senza disco (browser vecchi) si riceve in memoria, ma non oltre questo. */
const MEMORY_MAX = 1024 * 1024 * 1024
const MANIFEST_PART = 60_000
const OPFS_PREFIX = 'dpq-file-'

const randomHex = (bytes: number) =>
  Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (b) => b.toString(16).padStart(2, '0')).join('')

/** Percorso ricevuto: segmenti puliti, niente "..", niente percorsi assoluti. */
function cleanPath(p: string): string | null {
  const segs = p.split(/[/\\]+/).map((s) => cleanFileName(s) ?? '').filter((s) => s && s !== '.' && s !== '..')
  return segs.length && segs.length <= 32 ? segs.join('/') : null
}

/** Indice del file che contiene la posizione `pos` (ricerca binaria). */
function entryAt(entries: Entry[], pos: number): number {
  let lo = 0
  let hi = entries.length - 1
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (entries[mid].o <= pos) lo = mid
    else hi = mid - 1
  }
  return lo
}

// ---------- dove scrive chi riceve ----------

type Result = { url?: string; saved?: boolean; whole?: File }
type Sink = {
  write(pos: number, data: ArrayBuffer): void
  finish(): Promise<Result>
  abort(): void
}

type Writable = {
  write(d: { type: 'write'; position: number; data: ArrayBuffer }): Promise<void>
  close(): Promise<void>
  abort(): Promise<void>
}
type FileHandle = { kind?: 'file'; createWritable(o?: { keepExistingData?: boolean }): Promise<Writable>; getFile(): Promise<File> }
type DirHandle = {
  getFileHandle(name: string, o?: { create?: boolean }): Promise<FileHandle>
  getDirectoryHandle(name: string, o?: { create?: boolean }): Promise<DirHandle>
  removeEntry(name: string): Promise<void>
  keys?(): AsyncIterable<string>
}
type Pickers = {
  showSaveFilePicker?: (o: { suggestedName: string }) => Promise<FileHandle>
  showDirectoryPicker?: (o: { mode: 'readwrite' }) => Promise<DirHandle>
}
const pickers = () => (typeof window === 'undefined' ? {} : (window as unknown as Pickers))

async function opfsDir(): Promise<DirHandle | null> {
  try {
    const sd = navigator.storage as unknown as { getDirectory?: () => Promise<DirHandle> }
    return sd.getDirectory ? await sd.getDirectory() : null
  } catch {
    return null
  }
}

/** File scelto sul computer: scrittura diretta. */
async function pickedFileSink(h: FileHandle): Promise<Sink> {
  const w = await h.createWritable({ keepExistingData: false })
  let chain = Promise.resolve()
  let failed: unknown = null
  return {
    write(pos, data) {
      chain = chain.then(() => w.write({ type: 'write', position: pos, data })).catch((e) => void (failed = e))
    },
    async finish() {
      await chain
      if (failed) throw failed
      await w.close()
      return { saved: true }
    },
    abort() {
      void chain.then(() => w.abort()).catch(() => {})
    },
  }
}

/** Cartella scelta sul computer: ogni file al suo posto, con le sottocartelle. */
function pickedDirSink(root: DirHandle, entries: Entry[]): Sink {
  const dirs = new Map<string, Promise<DirHandle>>([['', Promise.resolve(root)]])
  const dirOf = (path: string): Promise<DirHandle> => {
    const cached = dirs.get(path)
    if (cached) return cached
    const i = path.lastIndexOf('/')
    const parent = dirOf(i < 0 ? '' : path.slice(0, i))
    const p = parent.then((d) => d.getDirectoryHandle(path.slice(i + 1), { create: true }))
    dirs.set(path, p)
    return p
  }
  type Open = { w: Promise<Writable>; chain: Promise<void>; left: number }
  const open = new Map<number, Open>()
  const left = entries.map((e) => e.s)
  let failed: unknown = null
  let all: Promise<unknown>[] = []
  const fileOf = (i: number): Open => {
    let o = open.get(i)
    if (!o) {
      const path = entries[i].p
      const k = path.lastIndexOf('/')
      const w = dirOf(k < 0 ? '' : path.slice(0, k))
        .then((d) => d.getFileHandle(path.slice(k + 1), { create: true }))
        .then((h) => h.createWritable({ keepExistingData: false }))
      o = { w, chain: w.then(() => {}), left: left[i] }
      open.set(i, o)
    }
    return o
  }
  return {
    write(pos, data) {
      let off = 0
      let i = entryAt(entries, pos)
      while (off < data.byteLength && i < entries.length) {
        const e = entries[i]
        const at = pos + off - e.o
        const n = Math.min(data.byteLength - off, e.s - at)
        if (n > 0) {
          const o = fileOf(i)
          const piece = data.slice(off, off + n)
          o.left -= n
          const done = o.left <= 0
          o.chain = o.chain
            .then(() => o.w)
            .then(async (w) => {
              await w.write({ type: 'write', position: at, data: piece })
              if (done) await w.close()
            })
            .catch((err) => void (failed = err))
          if (done) all.push(o.chain)
          off += n
        }
        i++
      }
    },
    async finish() {
      // File vuoti: si creano anche loro.
      entries.forEach((e, i) => {
        if (e.s === 0) all.push(fileOf(i).w.then((w) => w.close()).catch((err) => void (failed = err)))
      })
      await Promise.all([...all, ...[...open.values()].map((o) => o.chain)])
      all = []
      if (failed) throw failed
      return { saved: true }
    },
    abort() {
      for (const o of open.values()) void o.chain.then(() => o.w).then((w) => w.abort()).catch(() => {})
    },
  }
}

/** Spazio privato del sito, con il worker (accesso sincrono: niente copie, anche decine di GB). */
function opfsSink(fid: string, mime: string, name: string): Promise<Sink> {
  return new Promise((resolve, reject) => {
    const fname = OPFS_PREFIX + fid
    const w = new Worker(new URL('./fileWorker.ts', import.meta.url), { type: 'module' })
    const waiting = new Map<string, (m: { ok: boolean; error?: string }) => void>()
    let failed: string | null = null
    w.onmessage = (e: MessageEvent<{ op: string; ok: boolean; error?: string }>) => {
      if (!e.data.ok) failed ??= e.data.error ?? 'write'
      waiting.get(e.data.op)?.(e.data)
    }
    const ask = (op: string, msg: unknown) =>
      new Promise<{ ok: boolean; error?: string }>((res) => {
        waiting.set(op, res)
        w.postMessage(msg)
      })
    void ask('open', { op: 'open', name: fname }).then((r) => {
      if (!r.ok) {
        w.terminate()
        return reject(new Error(r.error))
      }
      resolve({
        write(pos, data) {
          w.postMessage({ op: 'write', pos, data }, [data])
        },
        async finish() {
          const r = await ask('close', { op: 'close' })
          w.terminate()
          if (!r.ok || failed) throw new Error(failed ?? 'close')
          const dir = await opfsDir()
          const f = await dir!.getFileHandle(fname).then((h) => h.getFile())
          const whole = new File([f], name, { type: mime })
          return { whole }
        },
        abort() {
          void ask('abort', { op: 'abort' }).finally(() => w.terminate())
        },
      })
    })
  })
}

function memorySink(mime: string): Sink {
  const parts: { pos: number; data: ArrayBuffer }[] = []
  return {
    write(pos, data) {
      parts.push({ pos, data })
    },
    async finish() {
      parts.sort((a, b) => a.pos - b.pos)
      return { whole: new File(parts.map((p) => p.data), 'file', { type: mime }) }
    },
    abort() {
      parts.length = 0
    },
  }
}

/** File ricevuti nelle sessioni precedenti: si liberano. */
async function cleanOpfs(keep: Set<string>) {
  const dir = await opfsDir()
  if (!dir?.keys) return
  try {
    const names: string[] = []
    for await (const k of dir.keys()) names.push(k)
    for (const k of names) if (k.startsWith(OPFS_PREFIX) && !keep.has(k)) await dir.removeEntry(k).catch(() => {})
  } catch {
    /* non supportato */
  }
}

// ---------- un trasferimento ----------

type Job = {
  x: FileXfer
  pcs: RTCPeerConnection[]
  dcs: RTCDataChannel[]
  timer?: ReturnType<typeof setTimeout>
  // chi invia
  blob?: Blob
  manifest?: string
  cursor: number
  retry: [number, number][]
  busy: Set<RTCDataChannel>
  sent: number
  // chi riceve
  sink?: Sink
  /** Cartella scelta sul computer (la si apre quando arriva l'elenco). */
  pickedDir?: DirHandle
  parts?: string[]
  entries?: Entry[]
  early: [number, ArrayBuffer][]
  blocks: Map<number, number>
  /** Chiave AES-GCM del trasferimento (vedi sopra); raw: quella da mandare nella richiesta. */
  key?: Promise<CryptoKey>
  raw?: string
  /** Tentativo in corso per ogni blocco: i pezzi di un tentativo vecchio non si contano. */
  tries: Map<number, number>
  got: number
  whole?: File
  // velocità
  lastBytes: number
  lastAt: number
  wake?: { release(): Promise<void> } | null
}

export class Transfers {
  private jobs = new Map<string, Job>()
  private listeners = new Set<() => void>()
  private rev = 0
  private ticker: ReturnType<typeof setInterval> | undefined
  private deps: Deps
  private cleaned = false

  constructor(deps: Deps) {
    this.deps = deps
    // Chiudere la pagina interrompe i trasferimenti: il browser chiede conferma.
    if (typeof window !== 'undefined') {
      window.addEventListener('beforeunload', (e) => {
        if (this.active()) e.preventDefault()
      })
    }
  }

  // --- store per React ---
  subscribe = (fn: () => void) => {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }
  getRev = () => this.rev
  get = (fid: string): FileXfer | undefined => this.jobs.get(fid)?.x
  /** Trasferimenti in corso (per avvisare prima di chiudere). */
  active = () => [...this.jobs.values()].filter((j) => j.x.phase === 'connecting' || j.x.phase === 'transferring').length

  private emit() {
    this.rev++
    this.listeners.forEach((f) => f())
  }
  private patch(j: Job, p: Partial<FileXfer>) {
    j.x = { ...j.x, ...p }
    this.emit()
  }

  private newJob(x: FileXfer): Job {
    return {
      x, pcs: [], dcs: [], cursor: 0, retry: [], busy: new Set(), sent: 0,
      early: [], blocks: new Map(), tries: new Map(), got: 0, lastBytes: 0, lastAt: Date.now(),
    }
  }

  private cleanOnce() {
    if (this.cleaned) return
    this.cleaned = true
    void cleanOpfs(new Set([...this.jobs.keys()].map((k) => OPFS_PREFIX + k)))
  }

  // --- chi invia ---

  /**
   * Propone un file o una cartella (`files` con webkitRelativePath). Ritorna il trasferimento:
   * il suo id è anche l'id del messaggio nella chat.
   */
  offer(peer: string, files: File[]): FileXfer | null {
    if (!files.length) return null
    this.cleanOnce()
    const fid = randomHex(8)
    const folder = files.length > 1 || !!files[0].webkitRelativePath
    let x: FileXfer
    const j = this.newJob(null as unknown as FileXfer)
    if (!folder) {
      const f = files[0]
      x = { fid, peer, dir: 'out', name: f.name || 'file', size: f.size, mime: f.type || 'application/octet-stream', phase: 'offered', done: 0, speed: 0, stun: false, links: 0 }
      j.blob = f
    } else {
      let o = 0
      const entries: Entry[] = files.map((f) => {
        const e = { p: f.webkitRelativePath || f.name, s: f.size, o }
        o += f.size
        return e
      })
      const root = entries[0].p.includes('/') ? entries[0].p.split('/')[0] : `${files.length} file`
      x = { fid, peer, dir: 'out', name: root, size: o, mime: 'inode/directory', count: files.length, phase: 'offered', done: 0, speed: 0, stun: false, links: 0 }
      j.blob = new Blob(files) // i file restano su disco: si leggono a pezzi
      j.manifest = JSON.stringify(entries.map((e) => [e.p, e.s]))
    }
    j.x = x
    const raw = crypto.getRandomValues(new Uint8Array(32))
    j.raw = b64(raw)
    j.key = aesKey(raw, ['encrypt'])
    this.jobs.set(fid, j)
    this.emit()
    void this.deps
      .send(peer, { t: 'ft-req', fid, name: x.name, size: x.size, mime: x.mime, k: j.raw, ...(x.count ? { n: x.count } : {}) })
      .then((ok) => !ok && this.end(fid, 'failed', false))
    return x
  }

  // --- chi riceve ---

  /** Chi riceve accetta: sul computer sceglie subito dove salvare (dentro il clic). */
  async accept(fid: string): Promise<AcceptResult> {
    const j = this.jobs.get(fid)
    if (!j || j.x.dir !== 'in' || j.x.phase !== 'incoming') return 'cancelled'
    this.cleanOnce()
    const folder = !!j.x.count
    const pk = pickers()
    try {
      if (folder && pk.showDirectoryPicker) j.pickedDir = await pk.showDirectoryPicker({ mode: 'readwrite' })
      else if (!folder && pk.showSaveFilePicker) j.sink = await pickedFileSink(await pk.showSaveFilePicker({ suggestedName: j.x.name }))
    } catch (e) {
      if ((e as Error).name === 'AbortError') return 'cancelled'
    }
    if (!j.sink && !j.pickedDir) {
      const est = await navigator.storage?.estimate?.().catch(() => null)
      if (est?.quota && est.quota - (est.usage ?? 0) < j.x.size) return 'noSpace'
      try {
        j.sink = await opfsSink(fid, j.x.mime, j.x.name)
      } catch {
        if (j.x.size > MEMORY_MAX) return 'tooBig'
        j.sink = memorySink(j.x.mime)
      }
    }
    if (j.x.phase !== 'incoming') {
      j.sink?.abort()
      return 'cancelled'
    }
    this.patch(j, { phase: 'connecting' })
    this.arm(j, DIRECT_MS + STUN_MS + 15_000)
    if (!(await this.deps.send(j.x.peer, { t: 'ft-acc', fid }))) this.end(fid, 'failed')
    return 'ok'
  }

  decline(fid: string) {
    const j = this.jobs.get(fid)
    if (j?.x.phase === 'incoming') this.end(fid, 'declined')
  }

  cancel(fid: string) {
    const j = this.jobs.get(fid)
    if (j && !isOver(j.x.phase)) this.end(fid, 'cancelled')
  }

  /** Un file ricevuto (o un file della cartella), da salvare. */
  fileOf(fid: string, i?: number): File | null {
    const j = this.jobs.get(fid)
    if (!j?.whole) return null
    if (i === undefined) return j.whole
    const e = j.entries?.[i]
    if (!e) return null
    const n = e.p.split('/').pop() ?? 'file'
    return new File([j.whole.slice(e.o, e.o + e.s)], n)
  }

  /** Toglie dalla vista un trasferimento finito e libera lo spazio occupato. */
  forget(fid: string) {
    const j = this.jobs.get(fid)
    if (!j || !isOver(j.x.phase)) return
    if (j.x.url) URL.revokeObjectURL(j.x.url)
    void opfsDir().then((d) => d?.removeEntry(OPFS_PREFIX + fid).catch(() => {}))
    this.jobs.delete(fid)
    this.emit()
  }

  /** Chiude tutto (disattivazione). */
  closeAll() {
    for (const [fid, j] of this.jobs) if (!isOver(j.x.phase)) this.end(fid, 'cancelled')
  }

  /** Chat chiusa o persona bloccata. */
  endWith(peer: string) {
    for (const [fid, j] of this.jobs) if (j.x.peer === peer && !isOver(j.x.phase)) this.end(fid, 'cancelled')
  }

  // --- segnalazione (dalla chat cifrata) ---

  onPayload(from: string, p: Extract<Payload, { t: 'ft-req' | 'ft-acc' | 'ft-sdp' | 'ft-end' }>): FileXfer | null {
    const j = this.jobs.get(p.fid)
    if (j && j.x.peer !== from) return null
    switch (p.t) {
      case 'ft-req': {
        if (j) return null
        const x: FileXfer = {
          fid: p.fid, peer: from, dir: 'in', name: p.name, size: p.size, mime: p.mime, ...(p.n ? { count: p.n } : {}),
          phase: 'incoming', done: 0, speed: 0, stun: false, links: 0,
        }
        const nj = this.newJob(x)
        nj.key = aesKey(unb64(p.k), ['decrypt'])
        nj.key.catch(() => {}) // chiave non valida: si scopre al primo pezzo
        this.jobs.set(p.fid, nj)
        this.emit()
        return x
      }
      case 'ft-acc':
        if (!j) void this.deps.send(from, { t: 'ft-end', fid: p.fid, reason: 'failed' }) // file non più qui (app riaperta)
        else if (j.x.dir === 'out' && j.x.phase === 'offered') void this.connect(j, false)
        return null
      case 'ft-sdp':
        if (!j) return null
        if (p.offer && j.x.dir === 'in' && (j.x.phase === 'connecting' || j.x.phase === 'transferring')) void this.answer(j, p.sdps, p.stun)
        else if (!p.offer && j.x.dir === 'out' && j.x.phase === 'connecting') void this.onAnswer(j, p.sdps)
        return null
      case 'ft-end':
        if (!j || isOver(j.x.phase)) return null
        if (p.reason === 'done') {
          if (j.x.dir === 'out') this.end(p.fid, 'done', false)
          return null
        }
        this.end(p.fid, p.reason === 'decline' ? 'declined' : p.reason === 'cancel' ? 'cancelled' : 'failed', false)
        return null
    }
  }

  // --- connessioni ---

  private makePc(j: Job, stun: boolean) {
    const pc = new RTCPeerConnection({ iceServers: stun ? pickStun(this.deps.stunList()) : [] })
    pc.onconnectionstatechange = () => {
      if (!j.pcs.includes(pc) || pc.connectionState !== 'failed') return
      // Una connessione persa: le altre continuano; se cadono tutte, il trasferimento fallisce.
      if (j.x.phase === 'transferring' && !j.dcs.some((d) => d.readyState === 'open')) this.end(j.x.fid, 'failed', true, 'links')
    }
    return pc
  }

  private closePcs(j: Job) {
    for (const d of j.dcs) d.close()
    for (const pc of j.pcs) pc.close()
    j.dcs = []
    j.pcs = []
    j.busy.clear()
  }

  private openLinks = (j: Job) => j.dcs.filter((d) => d.readyState === 'open').length

  /** Chi invia: apre LINKS connessioni e manda le offerte tutte insieme. */
  private async connect(j: Job, stun: boolean) {
    this.closePcs(j)
    j.cursor = 0
    j.retry = []
    j.sent = 0
    this.patch(j, { phase: 'connecting', stun, links: 0, done: 0 })
    const pcs = Array.from({ length: LINKS }, () => this.makePc(j, stun))
    j.pcs = pcs
    pcs.forEach((pc, i) => this.attachSender(j, pc.createDataChannel('f', { ordered: true }), i === 0))
    const sdps = await Promise.all(
      pcs.map(async (pc) => {
        await pc.setLocalDescription(await pc.createOffer())
        return gather(pc, stun ? CALL_GATHER_STUN_MS : CALL_GATHER_MS)
      }),
    )
    if (j.pcs !== pcs || isOver(j.x.phase)) return
    if (!(await this.deps.send(j.x.peer, { t: 'ft-sdp', fid: j.x.fid, offer: true, stun, sdps }))) return this.end(j.x.fid, 'failed')
    // Il collegamento diretto non riesce: si riprova da soli con STUN.
    this.arm(j, stun ? STUN_MS : DIRECT_MS, () => (stun ? this.end(j.x.fid, 'failed') : void this.connect(j, true)))
  }

  private async onAnswer(j: Job, sdps: string[]) {
    await Promise.all(j.pcs.map((pc, i) => (sdps[i] ? pc.setRemoteDescription({ type: 'answer', sdp: sdps[i] }).catch(() => {}) : null)))
  }

  /** Chi riceve: risponde a ogni offerta (anche a quella nuova, con STUN). */
  private async answer(j: Job, offers: string[], stun: boolean) {
    this.closePcs(j)
    j.got = 0
    j.blocks.clear()
    this.patch(j, { phase: 'connecting', stun, links: 0, done: 0 })
    const pcs = offers.slice(0, LINKS).map(() => this.makePc(j, stun))
    j.pcs = pcs
    pcs.forEach((pc) => (pc.ondatachannel = (e) => this.attachReceiver(j, e.channel)))
    const sdps = await Promise.all(
      pcs.map(async (pc, i) => {
        await pc.setRemoteDescription({ type: 'offer', sdp: offers[i] })
        await pc.setLocalDescription(await pc.createAnswer())
        return gather(pc, stun ? CALL_GATHER_STUN_MS : CALL_GATHER_MS)
      }),
    )
    if (j.pcs !== pcs || isOver(j.x.phase)) return
    if (!(await this.deps.send(j.x.peer, { t: 'ft-sdp', fid: j.x.fid, offer: false, stun, sdps }))) return this.end(j.x.fid, 'failed')
    this.arm(j, stun ? STUN_MS + 5_000 : DIRECT_MS + STUN_MS + 15_000)
  }

  private arm(j: Job, ms: number, onTimeout?: () => void) {
    clearTimeout(j.timer)
    j.timer = setTimeout(() => {
      if (j.x.phase !== 'connecting') return
      if (onTimeout) onTimeout()
      else this.end(j.x.fid, 'failed')
    }, ms)
  }

  private started(j: Job) {
    if (j.x.phase !== 'connecting') return
    clearTimeout(j.timer)
    j.lastAt = Date.now()
    j.lastBytes = 0
    this.patch(j, { phase: 'transferring', startedAt: j.x.startedAt ?? Date.now() })
    this.startTicker()
    void this.keepAwake(j)
  }

  // --- chi invia: i canali ---

  private attachSender(j: Job, dc: RTCDataChannel, first: boolean) {
    dc.binaryType = 'arraybuffer'
    dc.bufferedAmountLowThreshold = LOW_WATER
    j.dcs.push(dc)
    dc.onopen = () => {
      this.started(j)
      this.patch(j, { links: this.openLinks(j) })
      // L'elenco dei file va prima dei dati, sul primo canale (chi riceve tiene da parte ciò che arriva prima).
      void (async () => {
        if (first && j.manifest) {
          // Anche i nomi dei file sono cifrati.
          const m = b64(new Uint8Array(await seal(await j.key!, KIND_MANIFEST, 0, new TextEncoder().encode(j.manifest).buffer)))
          const n = Math.ceil(m.length / MANIFEST_PART)
          if (dc.readyState !== 'open') return
          for (let i = 0; i < n; i++) dc.send(`#${i}/${n}:${m.slice(i * MANIFEST_PART, (i + 1) * MANIFEST_PART)}`)
        }
        if (j.x.size === 0) return // niente da mandare: chi riceve conferma subito
        void this.pump(j, dc)
      })()
    }
    dc.onmessage = (e) => {
      if (e.data === 'ok' && !isOver(j.x.phase)) this.end(j.x.fid, 'done', false)
    }
    dc.onclose = () => {
      if (j.dcs.includes(dc)) this.patch(j, { links: this.openLinks(j) })
    }
  }

  private chunkFor(j: Job, dc: RTCDataChannel): number {
    const pc = j.pcs[j.dcs.indexOf(dc)]
    const max = pc?.sctp?.maxMessageSize ?? 0
    return max > 0 ? Math.max(16 * 1024, Math.min(MAX_CHUNK, max)) : DEFAULT_CHUNK
  }

  private waitLow(dc: RTCDataChannel): Promise<void> {
    if (dc.bufferedAmount <= HIGH_WATER) return Promise.resolve()
    return new Promise((resolve) => {
      const go = () => {
        dc.removeEventListener('bufferedamountlow', go)
        dc.removeEventListener('close', go)
        resolve()
      }
      dc.addEventListener('bufferedamountlow', go)
      dc.addEventListener('close', go)
    })
  }

  /** Invio con coda piena: si aspetta che si svuoti e si riprova (il canale è vivo). */
  private async sendSafe(dc: RTCDataChannel, data: string | ArrayBuffer) {
    for (let i = 0; ; i++) {
      try {
        if (typeof data === 'string') dc.send(data)
        else dc.send(data)
        return
      } catch (e) {
        if (dc.readyState !== 'open' || i > 50 || (e as DOMException).name !== 'OperationError') throw e
        await new Promise<void>((r) => {
          const go = () => (dc.removeEventListener('bufferedamountlow', go), r())
          dc.addEventListener('bufferedamountlow', go)
          setTimeout(go, 200)
        })
      }
    }
  }

  private nextRange(j: Job, block: number): [number, number] | null {
    const r = j.retry.shift()
    if (r) return r
    const size = j.blob!.size
    if (j.cursor >= size) return null
    const start = j.cursor
    j.cursor = Math.min(size, start + block)
    return [start, j.cursor]
  }

  /** Un canale: prende il prossimo blocco libero, lo legge dal disco, lo manda a pezzi. */
  private async pump(j: Job, dc: RTCDataChannel) {
    if (j.busy.has(dc)) return
    j.busy.add(dc)
    try {
      const chunk = this.chunkFor(j, dc) - TAG // sul filo va anche il tag di AES-GCM
      const block = chunk * BLOCK_CHUNKS
      const key = await j.key!
      for (;;) {
        if (dc.readyState !== 'open' || isOver(j.x.phase) || !j.blob) return
        const range = this.nextRange(j, block)
        if (!range) return
        const [start, end] = range
        let ok = false
        try {
          const buf = await j.blob.slice(start, end).arrayBuffer()
          if (dc.readyState !== 'open') throw new Error('closed')
          await this.sendSafe(dc, `@${start}`)
          for (let off = 0; off < buf.byteLength; off += chunk) {
            await this.waitLow(dc)
            if (dc.readyState !== 'open' || isOver(j.x.phase)) throw new Error('closed')
            const piece = buf.slice(off, Math.min(buf.byteLength, off + chunk))
            await this.sendSafe(dc, await seal(key, KIND_DATA, start + off, piece))
            j.sent += piece.byteLength
          }
          ok = true
        } catch (e) {
          if (e instanceof DOMException && e.name === 'NotReadableError') return this.end(j.x.fid, 'failed', true, 'unreadable') // file sparito dal disco
        }
        if (!ok) {
          // Blocco rimasto a metà: torna in coda per un altro canale (chi riceve lo sovrascrive).
          if (isOver(j.x.phase)) return
          j.retry.push([start, end])
          const other = j.dcs.find((d) => d !== dc && d.readyState === 'open')
          if (!other) return this.end(j.x.fid, 'failed', true, 'nolink')
          void this.pump(j, other)
          return
        }
      }
    } finally {
      j.busy.delete(dc)
    }
  }

  // --- chi riceve: i canali ---

  private attachReceiver(j: Job, dc: RTCDataChannel) {
    dc.binaryType = 'arraybuffer'
    j.dcs.push(dc)
    let pos = -1
    let blockStart = -1
    let attempt = 0
    const opened = () => {
      this.started(j)
      this.patch(j, { links: this.openLinks(j) })
      if (j.x.size === 0 && !j.x.count) void this.complete(j)
    }
    dc.onopen = opened
    if (dc.readyState === 'open') queueMicrotask(opened)
    dc.onclose = () => {
      if (j.dcs.includes(dc)) this.patch(j, { links: this.openLinks(j) })
    }
    dc.onmessage = (e) => {
      if (isOver(j.x.phase) || j.x.phase === 'saving') return
      if (typeof e.data === 'string') {
        if (e.data[0] === '@') {
          const n = Number(e.data.slice(1))
          if (!Number.isSafeInteger(n) || n < 0 || n >= j.x.size) return
          pos = n
          blockStart = n
          // Blocco rimandato: i byte contati la volta prima non si contano due volte.
          j.got -= j.blocks.get(n) ?? 0
          j.blocks.set(n, 0)
          attempt = (j.tries.get(n) ?? 0) + 1
          j.tries.set(n, attempt)
        } else if (e.data[0] === '#') this.onManifestPart(j, e.data)
        return
      }
      const ct = e.data as ArrayBuffer
      const len = ct.byteLength - TAG
      if (pos < 0 || len < 0 || pos + len > j.x.size) return
      const at = pos
      const b = blockStart
      const a = attempt
      pos += len
      // In ordine di arrivo si assegna la posizione; la decifratura (asincrona) poi scrive lì.
      void (async () => {
        let data: ArrayBuffer
        try {
          data = await unseal(await j.key!, KIND_DATA, at, ct)
        } catch {
          return void this.end(j.x.fid, 'failed') // pezzo alterato o chiave sbagliata
        }
        if (isOver(j.x.phase) || j.tries.get(b) !== a) return
        this.write(j, at, data) // il buffer passa al worker e si stacca: dopo non si legge più
        j.got += len
        j.blocks.set(b, (j.blocks.get(b) ?? 0) + len)
        if (j.got >= j.x.size) void this.complete(j)
      })()
    }
  }

  private write(j: Job, pos: number, data: ArrayBuffer) {
    if (j.sink) j.sink.write(pos, data)
    else j.early.push([pos, data]) // cartella sul computer: si aspetta l'elenco dei file
  }

  private onManifestPart(j: Job, s: string) {
    const m = /^#(\d+)\/(\d+):/.exec(s)
    if (!m || j.entries) return
    const i = Number(m[1])
    const n = Number(m[2])
    if (n > 10_000 || i >= n) return
    j.parts ??= new Array(n).fill(null)
    j.parts[i] = s.slice(m[0].length)
    if (j.parts.some((p) => p === null)) return
    const sealed = j.parts.join('')
    j.parts = undefined
    void (async () => {
      let list: unknown
      try {
        const ct = unb64(sealed)
        list = JSON.parse(new TextDecoder().decode(await unseal(await j.key!, KIND_MANIFEST, 0, ct.buffer as ArrayBuffer)))
      } catch {
        return void this.end(j.x.fid, 'failed')
      }
      this.onManifest(j, list)
    })()
  }

  private onManifest(j: Job, list: unknown) {
    if (j.entries || isOver(j.x.phase)) return
    const entries: Entry[] = []
    let o = 0
    for (const it of Array.isArray(list) ? list : []) {
      const p = Array.isArray(it) && typeof it[0] === 'string' ? cleanPath(it[0]) : null
      const sz = Array.isArray(it) ? it[1] : -1
      if (!p || !Number.isSafeInteger(sz) || sz < 0) return void this.end(j.x.fid, 'failed')
      entries.push({ p, s: sz, o })
      o += sz
    }
    if (o !== j.x.size || entries.length !== j.x.count) return void this.end(j.x.fid, 'failed')
    j.entries = entries
    if (j.pickedDir && !j.sink) {
      j.sink = pickedDirSink(j.pickedDir, entries)
      for (const [p, d] of j.early) j.sink.write(p, d)
      j.early = []
    }
    if (j.got >= j.x.size) void this.complete(j)
  }

  private async complete(j: Job) {
    if (j.x.phase !== 'transferring' || !j.sink) return
    if (j.x.count && !j.entries) return // manca ancora l'elenco
    this.patch(j, { phase: 'saving', done: j.x.size, speed: 0 })
    try {
      const r = await j.sink.finish()
      for (const d of j.dcs) if (d.readyState === 'open') d.send('ok')
      void this.deps.send(j.x.peer, { t: 'ft-end', fid: j.x.fid, reason: 'done' })
      j.whole = r.whole
      this.finishJob(j, 'done', {
        ...(r.saved ? { saved: true } : {}),
        ...(r.whole && !j.entries ? { url: URL.createObjectURL(r.whole) } : {}),
        ...(r.whole && j.entries ? { entries: j.entries } : {}),
      })
    } catch (e) {
      this.end(j.x.fid, 'failed', true, String((e as Error)?.message ?? e))
    }
  }

  // --- fine ---

  private end(fid: string, how: FileEnd, tell = true, error?: string) {
    const j = this.jobs.get(fid)
    if (!j || isOver(j.x.phase)) return
    if (tell) {
      const reason: FileEndReason = how === 'declined' ? 'decline' : how === 'cancelled' ? 'cancel' : how === 'done' ? 'done' : 'failed'
      void this.deps.send(j.x.peer, { t: 'ft-end', fid, reason })
    }
    j.sink?.abort()
    this.finishJob(j, how, error ? { error } : undefined)
  }

  private finishJob(j: Job, how: FileEnd, r?: Partial<FileXfer>) {
    clearTimeout(j.timer)
    // Chi invia chiude dopo la conferma: i dati in coda sono già arrivati.
    setTimeout(() => this.closePcs(j), how === 'done' ? 1_000 : 0)
    j.blob = undefined
    j.early = []
    void j.wake?.release().catch(() => {})
    j.wake = null
    this.patch(j, {
      phase: how, speed: 0, links: 0, endedAt: Date.now(),
      ...(how === 'done' ? { done: j.x.size } : {}),
      ...(r ?? {}),
    })
    this.deps.onEnd(j.x)
  }

  // --- velocità e schermo acceso ---

  private startTicker() {
    if (this.ticker) return
    this.ticker = setInterval(() => {
      const now = Date.now()
      let any = false
      for (const j of this.jobs.values()) {
        if (j.x.phase !== 'transferring') continue
        any = true
        const queued = j.dcs.reduce((n, d) => n + (d.readyState === 'open' ? d.bufferedAmount : 0), 0)
        const bytes = j.x.dir === 'out' ? Math.max(0, j.sent - queued) : j.got
        const dt = (now - j.lastAt) / 1000
        const inst = dt > 0 ? Math.max(0, bytes - j.lastBytes) / dt : 0
        j.lastAt = now
        j.lastBytes = bytes
        j.x = { ...j.x, done: Math.min(j.x.size, bytes), speed: j.x.speed ? j.x.speed * 0.6 + inst * 0.4 : inst }
      }
      if (any) this.emit()
      else {
        clearInterval(this.ticker)
        this.ticker = undefined
      }
    }, 500)
  }

  private async keepAwake(j: Job) {
    try {
      const wl = (navigator as unknown as { wakeLock?: { request(t: 'screen'): Promise<{ release(): Promise<void> }> } }).wakeLock
      if (wl && !j.wake) j.wake = await wl.request('screen')
    } catch {
      /* non concesso */
    }
  }
}

/**
 * Questo dispositivo può ricevere una cartella intera: serve poter scegliere dove scriverla
 * (computer con Chrome/Edge). Sui telefoni no: chi invia lo sa (messaggio 'cap') e non la propone.
 */
export const canReceiveFolder = () => typeof window !== 'undefined' && !!(window as unknown as Pickers).showDirectoryPicker

export const isOver = (p: FilePhase) => p === 'done' || p === 'failed' || p === 'declined' || p === 'cancelled'

/** 1,2 GB · 350 MB · 12 KB */
export function fmtBytes(n: number): string {
  const u = ['B', 'KB', 'MB', 'GB', 'TB']
  let i = 0
  let v = n
  while (v >= 1000 && i < u.length - 1) {
    v /= 1000
    i++
  }
  return `${v >= 100 || i === 0 ? Math.round(v) : v.toFixed(1).replace('.', ',')} ${u[i]}`
}
