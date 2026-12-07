// Parametri di protocollo. Cambiarli rende l'app incompatibile con altre versioni.

/** Kind effimero (20000-29999): i relay lo inoltrano ma non lo salvano. */
export const KIND_PRESENCE = 20777

/**
 * Kind effimero degli annunci delle attività (bar, negozi, servizi…), pubblicati dai bot creati con
 * l'SDK. Kind a parte: le versioni dell'app che non li conoscono li ignorano, così un'attività non
 * compare mai come una persona.
 */
export const KIND_BIZ = 20778
/** Proof-of-work di ogni annuncio di attività: più caro di quello delle persone, contro lo spam. */
export const BIZ_POW = 16

/** Kind effimero usato solo per verificare i relay all'avvio. */
export const KIND_PROBE = 20779

/** Tag che identifica gli annunci di questa app (evita collisioni con altre app). */
export const APP_TAG = 'duepassiqui-v1'

/** Precisione geohash: 6 caratteri ≈ cella 1.2 × 0.6 km. È la zona che pubblichi. */
export const GEOHASH_PRECISION = 6

/**
 * Distanze selezionabili (km). La visibilità è reciproca: due persone si vedono solo se sono
 * entro la distanza minore tra le due scelte.
 */
export const RADIUS_OPTIONS = [1, 2, 5, 10, 20] as const
export const DEFAULT_RADIUS_KM = 2

/**
 * Precisione delle celle ascoltate: 6 caratteri (~1 km) fino a 2 km, 5 caratteri (~5 km) fino a
 * 10 km, 4 caratteri (~20-40 km) oltre. Con celle da 1 km un raggio di 10 km richiederebbe ~800
 * celle per richiesta ai relay; con celle da 5 km ne bastano ~40, ma a 20 km sarebbero ~250: lì
 * bastano poche celle da 4 caratteri. La distanza esatta si filtra poi sul telefono.
 */
export const listenPrecision = (radiusKm: number) => (radiusKm <= 2 ? 6 : radiusKm <= 10 ? 5 : 4)

/**
 * Precisione con cui si scelgono i relay di presenza: 4 caratteri ≈ 39 × 19.5 km (una città).
 * Tutti nella stessa area usano gli stessi relay, senza coordinarsi.
 */
export const RELAY_AREA_PRECISION = 4

/** Proof-of-work minima sugli annunci (anti-spam). 12 bit ≈ pochi ms su telefono. */
export const POW_DIFFICULTY = 12

/** Ogni quanto ripubblicare la presenza (gli eventi effimeri non restano sui relay). */
export const PRESENCE_INTERVAL_MS = 20_000

/** Dopo quanto un peer non più annunciato sparisce dalla lista. */
export const PEER_TTL_MS = 50_000

/** Annunci più vecchi di così vengono scartati (alcuni relay li trattengono e li ripetono). */
export const PRESENCE_MAX_AGE_S = 50

/** Limiti testo. */
export const MIN_NICK = 2
export const MAX_NICK = 24
export const MAX_DESCRIPTION = 280
export const MAX_TAGS = 5
export const MAX_MESSAGE = 2000

/**
 * Limite foto inline in base64 (ripiego se nessun server Blossom risponde).
 * NIP-44 cifra max 64 KB e il messaggio è cifrato due volte (seal + gift wrap).
 */
export const MAX_PHOTO_B64 = 22_000

/** Richieste in attesa accettate contemporaneamente (anti-flood). */
export const MAX_PENDING_REQUESTS = 10

/**
 * Gruppi: ogni messaggio viene cifrato e consegnato a ciascun membro (niente server di gruppo),
 * quindi il costo cresce con i membri. 8 tiene leggero l'invio dal telefono e lascia possibili,
 * in futuro, le chiamate di gruppo dirette (ognuno collegato a ognuno).
 */
export const MAX_GROUP_MEMBERS = 8
export const MAX_GROUP_NAME = 40

/** Durata predefinita della posizione condivisa. */
export const LOCATION_SHARE_TTL_MS = 30 * 60_000

// ---------- Relay ----------

/** Quanti relay per ruolo. */
export const RELAYS_PER_ROLE = 3

/** Tempo massimo per la verifica di un relay all'avvio. */
export const PROBE_TIMEOUT_MS = 6_000

/**
 * Due gruppi DISGIUNTI: chi vede la tua zona (presenza) non vede le tue conversazioni (inbox)
 * e viceversa. Liste verificate il 2026-12-01: inoltrano eventi effimeri e/o conservano
 * gift wrap (kind 1059) senza autenticazione. Devono essere uguali per tutti i client:
 * cambiarle equivale a cambiare protocollo.
 */
/**
 * Solo in sviluppo: con `localStorage['duepassiqui.devRelay'] = 'ws://localhost:7777'` tutto passa
 * da un relay locale, così le prove non pubblicano niente sui relay pubblici (dove lo vedrebbero
 * persone vere). Nel sito compilato questa riga non esiste.
 */
const DEV_RELAY: string | null = import.meta.env.DEV
  ? (() => {
      try {
        return localStorage.getItem('duepassiqui.devRelay')
      } catch {
        return null
      }
    })()
  : null

export const PRESENCE_POOL = DEV_RELAY ? [DEV_RELAY] : [
  'wss://nos.lol',
  'wss://nostr.mom',
  'wss://offchain.pub',
  'wss://relay.snort.social',
  'wss://nostr.oxtr.dev',
  'wss://relay.chorus.community',
]

export const INBOX_POOL = DEV_RELAY ? [DEV_RELAY] : [
  'wss://nostr.bitcoiner.social',
  'wss://nostr.data.haus',
  'wss://nostr.sathoarder.com',
  'wss://relay.angor.io',
  'wss://relay.coinos.io',
  'wss://relay.nos.social',
  'wss://auth.nostr1.com',
]

// ---------- Consegna messaggi ----------

/** Attesa della conferma di ricezione prima di reinviare. */
export const ACK_TIMEOUT_MS = 15_000

/** Tentativi totali di invio di un messaggio. */
export const MAX_SEND_ATTEMPTS = 3

/** Dopo quanto tempo in background si considera la connessione da rifare. */
export const RESUME_AFTER_HIDDEN_MS = 5_000

// ---------- Foto via Blossom ----------

/**
 * Server Blossom che accettano dati cifrati da chiavi anonime (verificati il 2026-12-01).
 * Chi riceve scarica SOLO da questi host: un link arbitrario permetterebbe all'altra persona
 * di scoprire il tuo IP con un server suo.
 */
/**
 * Solo in sviluppo: `localStorage['duepassiqui.devBlossom'] = 'http://localhost:3300'` fa passare
 * foto e documenti da un server Blossom locale (es. `sdk/scripts/dev-blossom.mjs`).
 */
const DEV_BLOSSOM: string | null = import.meta.env.DEV
  ? (() => {
      try {
        return localStorage.getItem('duepassiqui.devBlossom')
      } catch {
        return null
      }
    })()
  : null

export const BLOSSOM_SERVERS = DEV_BLOSSOM ? [DEV_BLOSSOM] : [
  'https://nostr.download',
  'https://blossom.yakihonne.com',
  'https://blossom.data.haus',
]

/** Lato lungo massimo e qualità della foto. */
export const PHOTO_MAX_SIDE = 2048
export const PHOTO_QUALITY = 0.85

/** Dimensioni massime (prima della cifratura). I server Blossom usati accettano fino a 60 MB. */
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024
export const MAX_VIDEO_BYTES = 50 * 1024 * 1024
/** Vocali: 60 s di Opus/AAC stanno ampiamente sotto i 2 MB. */
export const MAX_AUDIO_BYTES = 2 * 1024 * 1024
export const MAX_VIDEO_SECONDS = 60

/** Contenuti a tempo: secondi di visibilità dopo l'apertura (una sola volta). */
export const VIEW_TIMERS = [10, 20, 30] as const

/** Se l'altra persona non conferma lo scaricamento, il file viene cancellato comunque. */
export const BLOB_DELETE_AFTER_MS = 10 * 60_000

// ---------- Chiamate ----------

/**
 * Server STUN pubblici, usati SOLO se l'utente sceglie "Riprova con server STUN" dopo che la
 * connessione diretta non è riuscita. Ne vengono scelti 2 a caso per chiamata: nessun fornitore
 * vede abbastanza chiamate da ricostruire abitudini. Lo STUN vede solo l'indirizzo IP, mai
 * audio o video. Sovrascrivibili da config.json ("calls.stunServers"), es. con uno STUN proprio.
 */
export const PUBLIC_STUN = [
  'stun:stun.cloudflare.com:3478',
  'stun:stun.l.google.com:19302',
  'stun:stun1.l.google.com:19302',
  'stun:stun2.l.google.com:19302',
  'stun:stun3.l.google.com:19302',
  'stun:stun4.l.google.com:19302',
  'stun:global.stun.twilio.com:3478',
  'stun:stun.nextcloud.com:443',
  'stun:stun.sipgate.net:3478',
]

/** Attesa della risposta prima di considerare la chiamata senza risposta. */
export const CALL_RING_MS = 45_000
/** Tempo concesso alla connessione diretta (o via STUN) per stabilirsi. */
export const CALL_CONNECT_MS = 20_000
/** Raccolta degli indirizzi prima di inviare offerta o risposta. */
export const CALL_GATHER_MS = 2_500
export const CALL_GATHER_STUN_MS = 5_000

/** Segnalazioni tra persone vicine (NIP-56): evento pubblico che scade dopo 24 ore. */
export const KIND_REPORT = 1984
/** Proof-of-work più alto degli annunci: segnalare costa ~1 s di calcolo sul telefono. */
export const REPORT_POW = 16
export const REPORT_TTL_S = 24 * 3600
/** Avviso "segnalato" solo da questo numero di persone diverse in su. */
export const REPORT_THRESHOLD = 2

/** "Sta scrivendo": al massimo un avviso ogni 4 s; resta visibile 5 s dall'ultimo. */
export const TYPING_SEND_EVERY_MS = 4_000
export const TYPING_SHOW_MS = 5_000

/** Avvicinamento in tempo reale: dura al massimo 15 minuti, una posizione ogni 10 s. */
export const NEAR_TTL_MS = 15 * 60_000
export const NEAR_SEND_MS = 10_000

/**
 * Eventi pubblici di zona (bacheca e gruppi aperti): kind normale (conservato dai relay), con
 * proof-of-work, scadenza e i tag `g` della zona.
 */
export const KIND_ZONE = 7720
export const ZONE_POW = 16
export const MAX_POST = 280
/** Un messaggio in bacheca ogni 10 minuti (limite locale). */
export const POST_EVERY_MS = 10 * 60_000
export const POST_HOURS = [1, 3, 6] as const
/** Gruppi aperti: l'annuncio scade dopo 10 minuti e chi gestisce il gruppo lo rinnova ogni 4. */
export const OPEN_GROUP_TTL_S = 10 * 60
export const OPEN_GROUP_REFRESH_MS = 4 * 60_000

/**
 * Attestati di incontro di persona (NIP-32, kind 1985, spazio "duepassiqui"): pubblici, firmati da
 * chi ha incontrato, con proof-of-work. Si cercano sui relay scelti dalla chiave della persona.
 */
export const KIND_VOUCH = 1985
export const VOUCH_NS = 'duepassiqui'
export const VOUCH_POW = 16
/** Quanto resta valida in memoria la reputazione letta dai relay. */
export const REP_CACHE_MS = 10 * 60_000
/**
 * Da questa data gli annunci senza biglietto d'ingresso (ticket.ts) vengono ignorati. Prima si
 * accettano, per dare tempo a tutti di aggiornare l'app.
 */
export const TICKET_REQUIRED_FROM = Date.parse('2027-01-15T00:00:00Z')

/** Codice sorgente (GPL-3.0): la licenza chiede di renderlo disponibile a chi usa l'app. */
export const SOURCE_URL = 'https://github.com/nicolorisitano82/DuePassiQui'

/** Tracce lasciate nei luoghi (spots.ts): evento pubblico con testo cifrato dalla cella. */
export const KIND_SPOT = 7721
export const SPOT_POW = 16
export const MAX_SPOT = 280
export const SPOT_MAX_DAYS = 7
/** Una traccia ogni 5 minuti (limite solo locale). */
export const SPOT_EVERY_MS = 5 * 60_000

/** Eventi (gruppi aperti con QR): fino a 50 persone; le chiamate di gruppo restano fino a 8. */
export const MAX_EVENT_MEMBERS = 50
/** "Ci sarò": al massimo 3 annunci al giorno (limite locale) e fino a 24 ore prima. */
export const MAX_PLANS_PER_DAY = 3
export const PLAN_AHEAD_MS = 24 * 3600_000
export const PLAN_LASTS_MS = 2 * 3600_000

/** Stanza del posto: chat pubblica di chi è nel raggio di ~150-300 m, messaggi che durano 3 ore. */
export const KIND_ROOM = 7722
export const ROOM_POW = 12
export const ROOM_TTL_S = 3 * 3600
export const ROOM_EVERY_MS = 4_000
export const MAX_ROOM_MSG = 280
/** Modalità viaggio: soggiorni fino a 31 giorni, annunciati fino a 180 giorni prima; visibili entro 25 km. */
export const MAX_TRIP_DAYS = 31
export const TRIP_AHEAD_DAYS = 180
export const TRIP_SEE_KM = 25
/** Capsule del tempo: si aprono fino a un anno dopo. */
export const CAPSULE_MAX_DAYS = 365

/** Rientro sicuro: ogni quanto si manda la posizione, quando una sosta è "lunga", quando manca il segnale. */
export const HOME_FIX_MS = 30_000
export const HOME_STILL_MS = 4 * 60_000
export const HOME_ASK_MS = 60_000
export const HOME_QUIET_MS = 2 * 60_000
export const HOME_SIGNAL_ALARM_MS = 8 * 60_000
