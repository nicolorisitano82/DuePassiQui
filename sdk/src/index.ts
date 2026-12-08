/**
 * DuePassiQui Bot SDK — porta un'attività (bar, ristorante, negozio, servizio…) dentro DuePassiQui.
 *
 * Il bot si annuncia in zona come attività (non come persona), riceve le chat dei clienti,
 * accetta da solo e risponde: testo con risposte rapide, listino (menu, catalogo, servizi),
 * posizione, immagini e PDF (es. il menu). Tutto cifrato come le chat dell'app (NIP-17), senza server.
 *
 * Il bot non può iniziare una chat: parla solo con chi gli scrive.
 */
import { EventEmitter } from 'node:events'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { SimplePool } from 'nostr-tools/pool'
import { finalizeEvent, generateSecretKey, getPublicKey, type NostrEvent } from 'nostr-tools/pure'
import { minePow } from 'nostr-tools/nip13'
import * as nip17 from 'nostr-tools/nip17'
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js'
import {
  ACK_TIMEOUT_MS,
  BLOSSOM_SERVERS,
  BIZ_POW,
  DEFAULT_RADIUS_KM,
  INBOX_POOL,
  KIND_BIZ,
  KIND_PRESENCE,
  APP_TAG,
  listenPrecision,
  MAX_MESSAGE,
  MAX_PHOTO_B64,
  PEER_TTL_MS,
  PRESENCE_INTERVAL_MS,
  PRESENCE_POOL,
  RELAYS_PER_ROLE,
  RELAY_AREA_PRECISION,
} from '../../src/lib/config'
import { areaOf, cellOf } from '../../src/lib/geoCells'
import { decodePayload, encodePayload, IMAGE_MIME, isRadius, PDF_MIME, type ContentPayload, type Payload, type Radius } from '../../src/lib/protocol'
import { loadFile, Uploader, type FileSource } from './media'
import { qrSvg } from './qr'
import { probeRelays, rankRelays } from '../../src/lib/relays'
import { ticketBits, TICKET_BITS, validTicket } from '../../src/lib/ticket'
import {
  BIZ_KINDS,
  bizContent,
  bizLeaveContent,
  bizLinkHash,
  bizTags,
  cleanCatalog,
  cleanQuick,
  isBizKind,
  type BizInfo,
  type BizKind,
  type BizOffer,
  type Catalog,
  type CatalogItem,
  type CatalogSection,
} from '../../src/lib/biz'

export { BIZ_KINDS, type FileSource, type BizInfo, type BizKind, type Catalog, type CatalogItem, type CatalogSection, type Radius }

export type BotOptions = {
  /** Cartella dove il bot salva chiave, biglietto e stato (clienti, messaggi già visti). */
  dataDir: string
  /** Chi sei: nome, descrizione, categoria, indirizzo, orari, parole chiave. */
  business: BizInfo
  /** Dove sei. Esce solo la cella geohash (~1 km), come per le persone. */
  location: { lat: number; lon: number }
  /** Entro quanti km farti trovare (1, 2, 5, 10, 20). Predefinito 2. */
  radiusKm?: Radius
  /** Listino da inviare con `chat.sendCatalog()` / `chat.sendMenu()`. */
  catalog?: Catalog
  /**
   * Menu come file (PDF o immagine), inviato da `chat.sendMenu()` insieme al listino (se c'è).
   * Percorso, oppure byte con nome: `{ data, name: 'menu.pdf' }`.
   */
  menuFile?: FileSource
  /**
   * Primo messaggio dopo che un cliente scrive: una stringa, `{ text, image?, quick? }` (con
   * un'immagine promozionale prima del testo), o una funzione che li restituisce.
   */
  greeting?: string | Reply | ((chat: Chat) => string | Reply | undefined)
  /** Risposte rapide predefinite (pulsanti sotto i messaggi del bot). Max 6, 40 caratteri l'una. */
  quickReplies?: string[]
  /**
   * Solo per le prove: usa questi relay al posto di quelli pubblici (es. un relay locale
   * `ws://localhost:7777`). L'app deve usare gli stessi (in sviluppo: `duepassiqui.devRelay`).
   */
  relays?: string[]
  /**
   * Server Blossom per immagini e PDF (cifrati). Predefiniti: gli stessi dell'app, che scarica
   * solo da quelli. Per le prove: un server locale (in sviluppo l'app usa `duepassiqui.devBlossom`).
   */
  blossom?: string[]
  /**
   * Offerta lampo mostrata in "Attività in zona" (es. happy hour) e notificata a chi ti segue.
   * Testo max 80 caratteri, scadenza al massimo tra 7 giorni. Cambiala con `bot.setOffer()`.
   */
  offer?: { text: string; until: Date | number }
  /** Indirizzo dell'app per il link e il QR (predefinito: il sito ufficiale). */
  appUrl?: string
  /** Log diagnostico (predefinito: console). `false` per silenziare. */
  log?: ((msg: string) => void) | false
}

export type Reply = {
  text: string
  quick?: string[]
  /** Immagine inviata prima del testo (es. promozione del giorno). */
  image?: FileSource
}

export type IncomingMessage =
  | { kind: 'text'; id: string; text: string }
  | { kind: 'location'; id: string; lat: number; lon: number; acc: number }
  | { kind: 'photo'; id: string; dataUrl: string }
  /** Foto, video o vocale grande (su Blossom, cifrato): l'SDK non lo scarica. */
  | { kind: 'media'; id: string; mime: string }
  | { kind: 'meet'; id: string; place: string; at: number }

type Customer = { name: string; description: string; tags: string[]; ib: string[]; since: number; open: boolean }
type Saved = { customers: Record<string, Customer>; seen: string[] }
type Outgoing = { to: string; payload: ContentPayload; attempts: number; timer?: ReturnType<typeof setTimeout> }

const MAX_ATTEMPTS = 4
const MAX_SEEN = 5_000

const uniq = <T>(xs: T[]) => [...new Set(xs)]
const randomHex = (bytes: number) => bytesToHex(crypto.getRandomValues(new Uint8Array(bytes)))

/** Una conversazione con un cliente. */
export class Chat {
  readonly bot: Bot
  readonly pubkey: string
  constructor(bot: Bot, pubkey: string) {
    this.bot = bot
    this.pubkey = pubkey
  }
  /** Nickname del cliente. */
  get name(): string {
    return this.bot.customerOf(this.pubkey)?.name ?? '—'
  }
  get description(): string {
    return this.bot.customerOf(this.pubkey)?.description ?? ''
  }
  /** Risposta di testo, con eventuali risposte rapide (altrimenti quelle predefinite). */
  reply(text: string, opts: { quick?: string[] | false } = {}): Promise<boolean> {
    const quick = opts.quick === false ? undefined : cleanQuick(opts.quick ?? this.bot.quickReplies)
    const t = text.trim().slice(0, MAX_MESSAGE)
    if (!t) return Promise.resolve(false)
    return this.bot.deliver(this.pubkey, { t: 'msg', mid: randomHex(8), text: t, ...(quick ? { qr: quick } : {}) })
  }
  /** Invia il listino (quello delle opzioni, o uno diverso). */
  sendCatalog(cat?: Catalog): Promise<boolean> {
    const c = cleanCatalog(cat ?? this.bot.catalog)
    if (!c) return Promise.resolve(false)
    return this.bot.deliver(this.pubkey, { t: 'menu', mid: randomHex(8), cat: c })
  }
  /** Posizione (di default quella dell'attività), visibile per `minutes` minuti. */
  sendLocation(opts: { lat?: number; lon?: number; acc?: number; minutes?: number } = {}): Promise<boolean> {
    const { lat, lon } = { ...this.bot.location, ...opts }
    const exp = Date.now() + (opts.minutes ?? 60) * 60_000
    return this.bot.deliver(this.pubkey, { t: 'loc', mid: randomHex(8), lat, lon, acc: opts.acc ?? 15, exp })
  }
  /**
   * Immagine (JPEG, PNG, WebP, GIF fino a 10 MB) o PDF: percorso o byte. Un JPEG piccolo viaggia
   * dentro il messaggio; il resto viene cifrato e caricato su Blossom (una volta, poi riusato).
   */
  async sendFile(src: FileSource): Promise<boolean> {
    const f = await loadFile(src)
    const inline = f.mime === IMAGE_MIME ? `data:image/jpeg;base64,${Buffer.from(f.bytes).toString('base64')}` : ''
    if (inline && inline.length <= MAX_PHOTO_B64 + 23) return this.bot.deliver(this.pubkey, { t: 'img', mid: randomHex(8), data: inline })
    const ref = await this.bot.uploader.upload(f)
    const name = f.mime === PDF_MIME ? (f.name ?? 'menu.pdf') : undefined
    return this.bot.deliver(this.pubkey, { t: 'blob', mid: randomHex(8), ...ref, ...(name ? { name } : {}) })
  }
  /** Immagine: vedi `sendFile`. */
  sendImage(src: FileSource): Promise<boolean> {
    return this.sendFile(src)
  }
  /** PDF (es. il menu). Il nome si vede nella chat: `{ data, name }` o il nome del file. */
  sendPdf(src: FileSource): Promise<boolean> {
    return this.sendFile(src)
  }
  /** @deprecated usa `sendImage`. */
  sendPhoto(jpeg: Uint8Array): Promise<boolean> {
    return this.sendFile(jpeg)
  }
  /** Il menu: il listino (se c'è nelle opzioni) e il file del menu (se c'è). */
  async sendMenu(): Promise<boolean> {
    let ok = false
    if (this.bot.catalog) ok = await this.sendCatalog()
    if (this.bot.opts.menuFile) ok = (await this.sendFile(this.bot.opts.menuFile)) || ok
    return ok
  }
  /** Chiude la conversazione (il cliente può riscrivere quando vuole). */
  close(): Promise<void> {
    return this.bot.closeChat(this.pubkey)
  }
}

type Handler = (chat: Chat, msg: Extract<IncomingMessage, { kind: 'text' }>) => unknown

/**
 * Il bot. Eventi:
 *  - `chat` (chat): un cliente nuovo ha scritto (il bot ha già accettato e salutato);
 *  - `message` (chat, msg): un messaggio non gestito da `hears`;
 *  - `closed` (chat): il cliente ha chiuso la chat;
 *  - `ready` (): annunciato in zona;
 *  - `error` (err).
 */
export class Bot extends EventEmitter {
  readonly opts: BotOptions
  readonly business: BizInfo
  readonly location: { lat: number; lon: number }
  readonly radius: Radius
  catalog?: Catalog
  quickReplies?: string[]

  private sk!: Uint8Array
  private ticket = ''
  pubkey = ''
  private pool: SimplePool | null = null
  private healthy = new Set<string>()
  private presencePool: string[]
  private inboxPool: string[]
  private cell: string
  private announceTo: string[] = []
  private inbox: string[] = []
  private inboxSub: { close: () => void } | null = null
  private zoneSub: { close: () => void } | null = null
  private listen: string[] = []
  private known = new Map<string, number>()
  private lastAnnounce = 0
  private arrivalTimer: ReturnType<typeof setTimeout> | undefined
  private timer: ReturnType<typeof setInterval> | undefined
  private saveTimer: ReturnType<typeof setTimeout> | undefined
  private customers: Record<string, Customer> = {}
  private seen = new Set<string>()
  private outbox = new Map<string, Outgoing>()
  private inboxOf = new Map<string, string[]>()
  private routes: { test: (text: string) => boolean; fn: Handler }[] = []
  private chats = new Map<string, Chat>()
  private log: (msg: string) => void
  private offer?: BizOffer
  readonly uploader: Uploader

  constructor(opts: BotOptions) {
    super()
    const b = opts.business
    if (!b?.name || b.name.trim().length < 2) throw new Error('business.name: almeno 2 caratteri')
    if (!b.description?.trim()) throw new Error('business.description: obbligatoria')
    if (!isBizKind(b.kind)) throw new Error(`business.kind: una tra ${BIZ_KINDS.join(', ')}`)
    const { lat, lon } = opts.location ?? {}
    if (!(Math.abs(lat) <= 90 && Math.abs(lon) <= 180)) throw new Error('location: lat/lon non validi')
    const radius = opts.radiusKm ?? DEFAULT_RADIUS_KM
    if (!isRadius(radius)) throw new Error('radiusKm: 1, 2, 5, 10 o 20')
    if (opts.catalog && !cleanCatalog(opts.catalog)) throw new Error('catalog: almeno una sezione con una voce')
    this.opts = opts
    this.business = b
    this.location = { lat, lon }
    this.radius = radius
    this.catalog = opts.catalog
    this.quickReplies = opts.quickReplies
    this.cell = cellOf({ lat, lon, acc: 0 })
    this.presencePool = opts.relays?.length ? opts.relays : PRESENCE_POOL
    this.inboxPool = opts.relays?.length ? opts.relays : INBOX_POOL
    this.uploader = new Uploader(opts.blossom?.length ? opts.blossom : BLOSSOM_SERVERS, () => this.sk)
    this.log = opts.log === false ? () => {} : (opts.log ?? ((m) => console.log(`[bot] ${m}`)))
    if (opts.offer) this.offer = checkOffer(opts.offer.text, opts.offer.until)
  }

  /**
   * Offerta lampo: compare subito in "Attività in zona" (con la scadenza) e chi ti segue riceve
   * un avviso quando è in zona. Una sola alla volta; `clearOffer()` per toglierla prima.
   */
  setOffer(text: string, until: Date | number): void {
    this.offer = checkOffer(text, until)
    void this.announce().catch((e) => this.emit('error', e))
  }

  clearOffer(): void {
    this.offer = undefined
    void this.announce().catch((e) => this.emit('error', e))
  }

  /**
   * Link che apre la chat con il bot, anche da lontano: da mettere in un QR sul tavolo, in
   * vetrina, sullo scontrino o sui social. Resta lo stesso finché non cambi la chiave in `dataDir`.
   */
  link(): string {
    if (!this.pubkey) throw new Error('link(): prima chiama start()')
    const base = (this.opts.appUrl ?? APP_URL).replace(/#.*$/, '')
    return base + bizLinkHash(this.pubkey, this.business.kind, this.business.name)
  }

  /** QR del link in SVG (stampabile a ogni dimensione). Salvato anche in `dataDir/qr.svg` all'avvio. */
  qrSvg(): string {
    return qrSvg(this.link())
  }

  /**
   * Risposta automatica ai messaggi che contengono una parola (o che rispettano una regex).
   * Il primo `hears` che corrisponde vince; gli altri messaggi arrivano all'evento `message`.
   */
  hears(match: string | string[] | RegExp, fn: Handler): this {
    const words = typeof match === 'string' ? [match] : Array.isArray(match) ? match : null
    const norm = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
    const test = words
      ? (text: string) => words.some((w) => norm(text).includes(norm(w)))
      : (text: string) => (match as RegExp).test(text)
    this.routes.push({ test, fn })
    return this
  }

  /** Avvia: chiave, verifica dei relay, annuncio in zona ogni 20 s, ascolto dei messaggi. */
  async start(): Promise<void> {
    if (this.pool) return
    // File del menu: errore subito (percorso sbagliato, formato non supportato), non al primo cliente.
    if (this.opts.menuFile) await loadFile(this.opts.menuFile)
    await this.loadKey()
    await this.loadState()
    this.pool = new SimplePool()
    this.healthy = await probeRelays(this.pool, this.presencePool, this.inboxPool)
    if (!this.presencePool.some((u) => this.healthy.has(u)) || !this.inboxPool.some((u) => this.healthy.has(u))) {
      this.log('attenzione: nessun relay risponde alla verifica, provo comunque')
    }
    this.inbox = await this.keyRelays(this.pubkey, this.inboxPool)
    this.announceTo = await this.keyRelays(this.cell.slice(0, RELAY_AREA_PRECISION), this.presencePool)
    this.inboxSub = this.pool.subscribe(
      this.inbox,
      { kinds: [1059], '#p': [this.pubkey], since: Math.floor(Date.now() / 1000) - 3 * 24 * 3600 },
      { onevent: (ev) => this.onWrap(ev) },
    )
    // Chi arriva in zona: il bot si annuncia subito, senza far aspettare il prossimo giro.
    const cells = areaOf(this.cell, this.radius, listenPrecision(this.radius))
    const areas = uniq(cells.map((c) => c.slice(0, RELAY_AREA_PRECISION)))
    this.listen = uniq((await Promise.all(areas.map((a) => this.keyRelays(a, this.presencePool)))).flat())
    this.zoneSub = this.pool.subscribe(
      this.listen,
      { kinds: [KIND_PRESENCE], '#g': cells, '#t': [APP_TAG] },
      { onevent: (ev) => this.onArrival(ev.pubkey, /"w":1[,}]/.test(ev.content)) },
    )
    await this.announce()
    this.timer = setInterval(() => void this.announce().catch((e) => this.emit('error', e)), PRESENCE_INTERVAL_MS)
    this.log(`online come "${this.business.name}" (${this.pubkey.slice(0, 8)}…) nella cella ${this.cell}`)
    await writeFile(join(this.opts.dataDir, 'qr.svg'), this.qrSvg()).catch(() => {})
    this.log(`link per i clienti: ${this.link()} (QR in ${join(this.opts.dataDir, 'qr.svg')})`)
    this.emit('ready')
  }

  /** Ferma: annuncia l'uscita (sparisce subito dagli elenchi) e chiude le connessioni. */
  async stop(): Promise<void> {
    if (!this.pool) return
    clearInterval(this.timer)
    clearTimeout(this.arrivalTimer)
    for (const o of this.outbox.values()) clearTimeout(o.timer)
    this.outbox.clear()
    this.inboxSub?.close()
    this.zoneSub?.close()
    await this.announce(true).catch(() => {})
    await this.saveNow()
    const pool = this.pool
    this.pool = null
    await new Promise((r) => setTimeout(r, 300))
    pool.close(uniq([...this.announceTo, ...this.listen, ...this.inbox, ...this.inboxOf.values()].flat()))
  }

  /** Chat con un cliente già noto (per scrivergli di nuovo mentre la chat è aperta). */
  chat(pubkey: string): Chat | null {
    return this.customers[pubkey]?.open ? this.chatOf(pubkey) : null
  }

  /** Clienti con una chat aperta. */
  get openChats(): Chat[] {
    return Object.entries(this.customers)
      .filter(([, c]) => c.open)
      .map(([pk]) => this.chatOf(pk))
  }

  customerOf(pubkey: string): Customer | undefined {
    return this.customers[pubkey]
  }

  // ---------- interni ----------

  private chatOf(pk: string): Chat {
    let c = this.chats.get(pk)
    if (!c) this.chats.set(pk, (c = new Chat(this, pk)))
    return c
  }

  private async loadKey() {
    await mkdir(this.opts.dataDir, { recursive: true })
    const file = join(this.opts.dataDir, 'key.json')
    try {
      const k = JSON.parse(await readFile(file, 'utf8'))
      this.sk = hexToBytes(k.sk)
      this.ticket = k.ticket
    } catch {
      this.sk = generateSecretKey()
      this.log('nuova identità: preparo il biglietto d’ingresso…')
    }
    this.pubkey = getPublicKey(this.sk)
    if (!validTicket(this.pubkey, this.ticket)) {
      this.ticket = mineTicketSync(this.pubkey)
      await writeFile(file, JSON.stringify({ sk: bytesToHex(this.sk), ticket: this.ticket }), { mode: 0o600 })
    }
  }

  private async loadState() {
    try {
      const s: Saved = JSON.parse(await readFile(join(this.opts.dataDir, 'state.json'), 'utf8'))
      this.customers = s.customers ?? {}
      this.seen = new Set(s.seen ?? [])
    } catch {
      /* primo avvio */
    }
  }

  private save() {
    if (this.saveTimer) return
    this.saveTimer = setTimeout(() => void this.saveNow(), 2_000)
  }

  private async saveNow() {
    clearTimeout(this.saveTimer)
    this.saveTimer = undefined
    const seen = [...this.seen].slice(-MAX_SEEN)
    this.seen = new Set(seen)
    const file = join(this.opts.dataDir, 'state.json')
    await writeFile(`${file}.tmp`, JSON.stringify({ customers: this.customers, seen } satisfies Saved), { mode: 0o600 })
    await rename(`${file}.tmp`, file)
  }

  /** Stessa scelta dei relay dell'app: i primi funzionanti più i primi della classifica teorica. */
  private async keyRelays(key: string, pool: string[]): Promise<string[]> {
    const ranked = await rankRelays(key, pool)
    const healthyTop = ranked.filter((u) => this.healthy.has(u)).slice(0, RELAYS_PER_ROLE)
    return uniq([...healthyTop, ...ranked.slice(0, RELAYS_PER_ROLE)])
  }

  private async inboxRelaysFor(pk: string): Promise<string[]> {
    const cached = this.inboxOf.get(pk)
    if (cached) return cached
    const declared = (this.customers[pk]?.ib ?? []).filter((u) => this.inboxPool.includes(u))
    const list = uniq([...declared, ...(await this.keyRelays(pk, this.inboxPool))])
    this.inboxOf.set(pk, list)
    return list
  }

  /** `wake`: l'app di quella persona è appena stata riaperta e chiede a tutti di riannunciarsi. */
  private onArrival(pk: string, wake = false) {
    const now = Date.now()
    const prev = this.known.get(pk)
    this.known.set(pk, now)
    if (this.known.size > 2_000) for (const [k, t] of this.known) if (now - t > PEER_TTL_MS) this.known.delete(k)
    if (prev && now - prev < PEER_TTL_MS && !wake) return
    // Appena annunciato: si riannuncia appena passa un secondo (non si salta: chi è appena
    // arrivato o tornato potrebbe non aver ricevuto quello di prima).
    if (this.arrivalTimer) return
    const wait = 1_000 - (now - this.lastAnnounce)
    if (wait <= 0) return void this.announce().catch((e) => this.emit('error', e))
    this.arrivalTimer = setTimeout(() => {
      this.arrivalTimer = undefined
      void this.announce().catch((e) => this.emit('error', e))
    }, wait)
  }

  private async announce(leave = false) {
    if (!this.pool) return
    this.lastAnnounce = Date.now()
    const now = Math.floor(Date.now() / 1000)
    const ib = this.inbox.filter((u) => this.inboxPool.includes(u))
    const tmpl = {
      kind: KIND_BIZ,
      created_at: now,
      tags: bizTags(this.cell, now, Math.ceil(PEER_TTL_MS / 1000)),
      content: leave ? bizLeaveContent() : bizContent(this.business, this.radius, ib, this.ticket, this.offer),
      pubkey: this.pubkey,
    }
    const ev = finalizeEvent(minePow(tmpl, BIZ_POW), this.sk)
    // Kind effimero: i relay non sempre confermano. Basta che uno lo prenda.
    await Promise.race([Promise.any(this.pool.publish(this.announceTo, ev)).catch(() => {}), new Promise((r) => setTimeout(r, 3_000))])
  }

  private async send(to: string, p: Payload): Promise<boolean> {
    if (!this.pool) return false
    const wrap = nip17.wrapEvent(this.sk, { publicKey: to }, encodePayload(p))
    try {
      await Promise.any(this.pool.publish(await this.inboxRelaysFor(to), wrap))
      return true
    } catch {
      return false
    }
  }

  /** Invio con conferma di ricezione e reinvio (come l'app). */
  deliver(to: string, payload: ContentPayload): Promise<boolean> {
    if (!this.customers[to]?.open) return Promise.resolve(false)
    const o: Outgoing = { to, payload, attempts: 0 }
    this.outbox.set(payload.mid, o)
    return this.attempt(payload.mid)
  }

  private async attempt(mid: string): Promise<boolean> {
    const o = this.outbox.get(mid)
    if (!o) return false
    o.attempts++
    const ok = await this.send(o.to, o.payload)
    if (this.outbox.get(mid) !== o) return ok
    o.timer = setTimeout(() => {
      if (this.outbox.get(mid) !== o) return
      if (o.attempts >= MAX_ATTEMPTS) {
        this.outbox.delete(mid)
        this.log(`messaggio ${mid} non confermato da ${o.to.slice(0, 8)}…`)
        return
      }
      void this.attempt(mid)
    }, ACK_TIMEOUT_MS)
    return ok
  }

  async closeChat(pk: string): Promise<void> {
    const c = this.customers[pk]
    if (!c?.open) return
    c.open = false
    this.save()
    await this.send(pk, { t: 'bye' })
  }

  private onWrap(wrap: NostrEvent) {
    if (this.seen.has(wrap.id)) return
    this.seen.add(wrap.id)
    let rumor
    try {
      rumor = nip17.unwrapEvent(wrap, this.sk)
    } catch {
      return
    }
    if (rumor.kind !== 14 || rumor.pubkey === this.pubkey || this.seen.has(rumor.id)) return
    this.seen.add(rumor.id)
    this.save()
    const p = decodePayload(rumor.content)
    if (!p) return
    void this.onPayload(rumor.pubkey, p).catch((e) => this.emit('error', e))
  }

  private async onPayload(from: string, p: Payload) {
    const c = this.customers[from]
    switch (p.t) {
      case 'req': {
        // Nuovo cliente (o cliente che torna dopo aver chiuso): si accetta sempre.
        const wasOpen = !!c?.open
        this.customers[from] = {
          name: p.n, description: p.d, tags: p.tags, ib: p.ib, since: c?.since ?? Date.now(), open: true,
        }
        this.inboxOf.delete(from)
        this.save()
        await this.send(from, { t: 'acc' })
        if (wasOpen) return
        const chat = this.chatOf(from)
        await this.greet(chat)
        this.emit('chat', chat)
        if (p.text.trim()) await this.onText(chat, { kind: 'text', id: randomHex(8), text: p.text })
        return
      }
      case 'bye':
      case 'dec':
        if (c?.open) {
          c.open = false
          this.save()
          this.emit('closed', this.chatOf(from))
        }
        return
      case 'ack': {
        const o = this.outbox.get(p.mid)
        if (o?.to === from) {
          clearTimeout(o.timer)
          this.outbox.delete(p.mid)
        }
        return
      }
      case 'sx-req':
        // Niente chat segrete con le attività.
        await this.send(from, { t: 'sx-end', sid: p.sid })
        return
      case 'call':
        await this.send(from, { t: 'call-end', cid: p.cid, reason: 'decline' })
        return
    }
    if (!('mid' in p) || !['msg', 'loc', 'img', 'blob', 'meet'].includes(p.t)) return
    if (!c) {
      // Cliente di prima di un riavvio senza stato: la chat nell'app è aperta, si riprende.
      this.customers[from] = { name: '—', description: '', tags: [], ib: [], since: Date.now(), open: true }
      this.save()
    }
    if (!this.customers[from].open) return
    await this.send(from, { t: 'ack', mid: p.mid })
    const key = `${from}:${p.mid}`
    if (this.seen.has(key)) return
    this.seen.add(key)
    this.save()
    const chat = this.chatOf(from)
    if (p.t === 'msg') return this.onText(chat, { kind: 'text', id: p.mid, text: p.text })
    const msg: IncomingMessage | null =
      p.t === 'loc'
        ? { kind: 'location', id: p.mid, lat: p.lat, lon: p.lon, acc: p.acc }
        : p.t === 'img'
          ? { kind: 'photo', id: p.mid, dataUrl: p.data }
          : p.t === 'blob'
            ? { kind: 'media', id: p.mid, mime: p.mime }
            : p.t === 'meet'
              ? { kind: 'meet', id: p.mid, place: p.place, at: p.at }
              : null
    if (msg) this.emit('message', chat, msg)
  }

  private async onText(chat: Chat, msg: Extract<IncomingMessage, { kind: 'text' }>) {
    const route = this.routes.find((r) => r.test(msg.text))
    if (route) await route.fn(chat, msg)
    else this.emit('message', chat, msg)
  }

  private async greet(chat: Chat) {
    const g = this.opts.greeting
    const r = typeof g === 'function' ? g(chat) : g
    if (!r) return
    if (typeof r === 'string') return void (await chat.reply(r))
    if (r.image) {
      // L'immagine prima: il testo (con le risposte rapide) resta l'ultimo messaggio.
      await chat.sendImage(r.image).catch((e) => this.log(`immagine del saluto non inviata: ${(e as Error).message}`))
    }
    await chat.reply(r.text, { quick: r.quick })
  }
}

/** Biglietto d'ingresso della chiave (una volta per identità, qualche secondo). */
function mineTicketSync(pk: string): string {
  for (let n = 0; ; n++) {
    const nonce = n.toString(36)
    if (ticketBits(pk, nonce) >= TICKET_BITS) return nonce
  }
}

const APP_URL = 'https://duepassiqui.altervista.org/'
const MAX_OFFER_MS = 7 * 86400_000

function checkOffer(text: string, until: Date | number): BizOffer {
  const t = typeof text === 'string' ? text.replace(/\s+/g, ' ').trim() : ''
  if (!t) throw new Error('offer.text: obbligatorio')
  if (t.length > 80) throw new Error('offer.text: max 80 caratteri')
  const u = until instanceof Date ? until.getTime() : until
  if (!Number.isFinite(u) || u <= Date.now()) throw new Error('offer.until: deve essere nel futuro')
  if (u - Date.now() > MAX_OFFER_MS) throw new Error('offer.until: al massimo tra 7 giorni')
  return { text: t, until: u }
}
