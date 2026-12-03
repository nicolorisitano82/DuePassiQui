import { useSyncExternalStore } from 'react'

/**
 * Lingua dell'interfaccia: italiano e inglese.
 *
 * - "auto" (predefinita): la prima lingua del browser tra italiano e inglese (navigator.languages);
 *   se nessuna delle due compare, inglese.
 * - Scelta manuale da Profilo / schermata iniziale, ricordata su questo dispositivo.
 *
 * I dizionari sono tipizzati: `en` deve avere esattamente le chiavi di `it`, altrimenti la build
 * non passa. I messaggi di sistema nelle chat vengono scritti nella lingua attiva in quel momento.
 */

export type Lang = 'it' | 'en'
export type LangPref = 'auto' | Lang

const it = {
  meta: { title: 'DuePassiQui — incontra chi è a due passi da te' },
  lang: { label: 'Lingua', auto: (l: string) => `Automatica (${l})`, it: 'Italiano', en: 'English' },
  common: {
    now: 'ora',
    secAgo: (n: number) => `${n}s fa`,
    minAgo: (n: number) => `${n} min fa`,
    location: 'Posizione',
    photo: 'Foto',
    video: 'Video',
    timed: (what: string) => `${what} a tempo`,
    you: 'Tu: ',
    distance: 'Distanza',
    ad: 'Pubblicità',
    cancel: 'Annulla',
  },
  app: {
    pickChat: 'Scegli una chat o scrivi a qualcuno nella tua zona.',
    multiChat: 'Puoi tenere aperte più chat: resti visibile a tutti finché sei attivo.',
    sections: 'Sezioni',
    tabPeers: 'Vicini',
    tabChats: 'Chat',
    tabProfile: 'Profilo',
    wantsToTalk: 'Vorrebbe parlarti',
    probing: 'Verifico i relay…',
    locating: 'Cerco posizione…',
    noLocation: 'Posizione non disponibile',
    online: (ok: number, all: number) => `Disponibile · ${ok}/${all} relay`,
    offline: 'Non visibile',
    netZone: 'Zona',
    netHealthy: 'Relay funzionanti',
    netPresence: 'Presenza',
    netListen: 'Ascolto',
    netInbox: 'Messaggi',
    updateReady: 'È disponibile una nuova versione di DuePassiQui. Aggiornare ora?',
  },
  setup: {
    savedChats: (n: number) => (n === 1 ? 'Hai una chat salvata' : `Hai ${n} chat salvate`),
    savedChatsHint:
      "Le riprendi con la stessa identità di prima: i messaggi arrivati mentre l'app era chiusa vengono recuperati.",
    title: 'Come ti presenti',
    intro:
      'Gli altri vedono solo nickname, descrizione e interessi. Niente foto profilo. Non usare il tuo nome vero né dati che ti identificano.',
    nick: 'Nickname',
    nickPh: 'Es. Lettrice_errante',
    nickMin: (n: number) => `Almeno ${n} caratteri.`,
    desc: 'Descrizione',
    descPh: 'Es. Di passaggio in città, mi va un caffè e due chiacchiere su viaggi e fotografia.',
    tags: (n: number) => `Interessi (max ${n}, separati da virgola)`,
    tagsPh: 'caffè, corsa, inglese',
    tagsTooMany: (n: number) => `Verranno usati solo i primi ${n}.`,
    distanceHint:
      'Vedi e sei visto entro questa distanza. Con chi ha scelto una distanza minore vale la sua: nessuno ti vede da più lontano di quanto hai scelto.',
    advanced: 'Avanzate: relay di comunità',
    advancedHint:
      'I relay pubblici vengono scelti in automatico in base alla zona. Qui puoi aggiungere relay tuoi o di un gruppo (uno per riga, wss://): verranno usati sempre, insieme a quelli automatici. Per incontrarsi lì, anche gli altri devono averli aggiunti.',
    relayPh: 'wss://relay.esempio.org',
    remembered: 'Nickname, descrizione, interessi e distanza restano salvati su questo dispositivo, anche dopo "Disattiva".',
    resume: 'Riprendi le chat',
    start: 'Rendimi disponibile',
    howTitle: 'Cosa succede quando ti attivi',
    how1: "Viene creata un'identità temporanea, distrutta quando ti disattivi.",
    how2:
      "Se chiudi il browser senza disattivarti, le chat restano salvate su questo dispositivo e riaprendo l'app riprendi da dove eri. Puoi disattivare il salvataggio nel Profilo.",
    how3: (km: number) =>
      `Vedi chi è disponibile entro circa ${km} km. Esce solo la tua zona (cella di circa 1 km), mai la posizione precisa, e nessuna distanza viene mostrata agli altri.`,
    how4: 'Le chat sono cifrate end-to-end. I relay vedono solo pacchetti cifrati, senza sapere chi parla con chi.',
    how5:
      'Zona e conversazioni passano da relay diversi: chi vede dove sei non vede con chi parli. I relay vedono comunque il tuo indirizzo IP; per nasconderlo usa una VPN o Tor.',
    how6:
      "Posizione precisa e foto si condividono solo dentro una chat, se lo decidi tu. Le foto viaggiano cifrate e l'altra persona non vede il tuo IP.",
    how7: "Resti visibile solo finché l'app è aperta.",
  },
  peers: {
    nickClash: (taken: string, me: string) =>
      `In zona c'era già qualcuno di nome ${taken}: per questa sessione gli altri ti vedono come ${me}.`,
    notVisible: 'Non sei visibile in zona',
    notVisibleHint: 'Le chat già aperte continuano a funzionare. Consenti la posizione nelle impostazioni del browser e riprova.',
    retry: 'Riprova',
    inZone: 'Nella tua zona',
    allInChats: 'Tutte le persone in zona sono già nelle tue chat.',
    nobody: (km: number) => `Nessuno disponibile entro circa ${km} km, per ora.`,
    refresh: "Gli annunci si aggiornano ogni 20 secondi. Resta con l'app aperta.",
    firstMsgPh: 'Primo messaggio (facoltativo)',
    sendRequest: 'Invia richiesta',
    hide: 'Nascondi',
    talk: 'Vorrei parlarti',
  },
  chats: {
    requests: 'Richieste',
    decline: 'Rifiuta',
    accept: 'Accetta',
    chats: 'Chat',
    active: (n: number) => `${n} attive`,
    none: 'Nessuna chat per ora.',
    noneHint: 'Dalla tab Vicini scrivi a qualcuno: puoi tenere aperte più chat insieme.',
    status: {
      outgoing: 'In attesa di risposta',
      incoming: 'Vuole parlarti',
      active: 'Chat attiva',
      declined: 'Rifiutata',
      closed: 'Chiusa',
    },
  },
  chat: {
    back: 'Torna alla lista',
    encrypted: 'Cifrata end-to-end',
    waitingAccept: 'In attesa che accetti',
    inactive: 'Non attiva',
    menu: 'Menu',
    close: 'Chiudi chat',
    block: 'Blocca',
    others: 'Altre chat',
    visible: (n: number) => `Visibile · ${n} in zona`,
    peopleInZone: 'Persone in zona',
    requestHint: 'Richiesta: apri la tab Chat per accettare',
    preparingVideo: 'Preparo il video…',
    preparingPhoto: 'Preparo la foto…',
    confirmLocation: 'Condividere la tua posizione precisa con questa persona per 30 minuti?',
    locating: 'Rilevo la posizione…',
    howSend: (video: boolean): string => (video ? 'Come vuoi inviare il video?' : 'Come vuoi inviare la foto?'),
    normal: 'Normale',
    timedHint:
      'A tempo: si apre una sola volta e sparisce dopo i secondi scelti (un video resta visibile almeno per tutta la sua durata). Nessuna app può impedire uno screenshot o una foto allo schermo.',
    shareLocation: 'Condividi posizione',
    sendMedia: 'Invia foto o video',
    messagePh: 'Scrivi un messaggio',
    send: 'Invia',
    canWriteAfter: 'Potrai scrivere quando accetterà.',
    ended: 'Chat terminata.',
    delivery: { sending: 'Invio in corso', sent: 'Inviato ai relay', delivered: 'Ricevuto', failed: 'Non consegnato' },
    retry: 'Non consegnato · Riprova',
    shared: (what: string): string => (what === 'Video' ? 'Video condiviso' : `${what} condivisa`),
    uploading: 'Cifro e carico…',
    downloading: (pct: string) => `Scarico e decifro… ${pct}`,
    unavailable: (what: string) => `${what} non disponibile.`,
    timedSent: (what: string, s: number) => `${what} a tempo · ${s} s`,
    sendFailed: 'Invio non riuscito.',
    opened: (what: string): string => (what === 'Video' ? 'Aperto' : 'Aperta'),
    notOpened: (what: string): string => (what === 'Video' ? 'Non ancora aperto' : 'Non ancora aperta'),
    seenByMe: (what: string): string => (what === 'Video' ? 'Video visto' : `${what} vista`),
    timedDownloading: (what: string, pct: string) => `${what} a tempo · scarico ${pct}`,
    timedLabel: (what: string) => `${what} a tempo`,
    tapToView: 'Tocca per vedere (una sola volta)',
    tapToClose: 'Tocca per chiudere',
    locExpired: 'Posizione condivisa (scaduta)',
    locValid: (acc: number, until: string) => `Posizione ±${acc} m · valida fino alle ${until}`,
    openMap: 'Apri nella mappa',
    gif: 'Invia una GIF',
    gifSearchPh: 'Cerca GIF',
    gifTrending: 'Di tendenza',
    gifNone: 'Nessuna GIF trovata.',
    gifError: 'GIF non disponibili al momento.',
    gifMore: 'Altre GIF',
    gifPrivacy: 'La ricerca passa da GIPHY, che vede cosa cerchi e il tuo IP. Chi riceve non contatta GIPHY: la GIF arriva cifrata.',
    sendingGif: 'Invio la GIF…',
  },
  groups: {
    created: 'Gruppo creato. Invita chi vuoi: ognuno deve accettare.',
    invited: (n: string) => `Hai invitato ${n}.`,
    youJoined: 'Ora fai parte del gruppo.',
    joined: (n: string) => `${n} ora fa parte del gruppo.`,
    declined: (n: string) => `${n} ha rifiutato l'invito.`,
    removed: (n: string) => `Hai tolto ${n} dal gruppo.`,
    left: (n: string) => `${n} ha lasciato il gruppo.`,
    gone: (n: string) => `${n} non fa più parte del gruppo.`,
    youWereRemoved: 'Chi gestisce il gruppo ti ha tolto.',
    newAdmin: (n: string) => `Ora gestisce il gruppo ${n}.`,
    youAreAdmin: 'Chi gestiva il gruppo è uscito: ora lo gestisci tu.',
    newGroup: 'Nuovo gruppo',
    name: 'Nome del gruppo',
    namePh: 'Es. Caffè in piazza',
    pick: (max: number) => `Chi inviti (fino a ${max})`,
    noCandidates: 'Nessuno da invitare: servono persone in zona o chat aperte.',
    firstMsgPh: 'Messaggio di invito (facoltativo)',
    create: 'Crea e invita',
    invitesYou: (by: string) => `${by} ti invita in un gruppo`,
    inside: (names: string) => `Dentro: ${names}`,
    join: 'Entra',
    members: (n: number) => (n === 1 ? '1 membro' : `${n} membri`),
    membersTitle: 'Membri',
    pending: 'Invitati, in attesa',
    admin: 'gestisce',
    you: 'tu',
    remove: 'Togli',
    withdraw: 'Ritira',
    invite: 'Invita',
    inviteMore: 'Invita altre persone',
    full: (max: number) => `Il gruppo è al completo (${max} persone).`,
    leave: 'Esci dal gruppo',
    onlyAdminInvites: 'Solo chi gestisce il gruppo può invitare.',
    how: 'Nessun server di gruppo: ogni messaggio è cifrato e consegnato a ciascun membro, come una chat privata.',
    status: { outgoing: '', incoming: 'Invito a un gruppo', active: 'Gruppo', declined: '', closed: 'Non sei più nel gruppo' },
    ended: 'Non fai più parte del gruppo.',
  },
  call: {
    voice: 'Chiamata vocale',
    video: 'Videochiamata',
    startVoice: 'Chiama',
    startVideo: 'Videochiama',
    calling: 'Chiamata in corso…',
    incomingVoice: 'Chiamata vocale in arrivo',
    incomingVideo: 'Videochiamata in arrivo',
    connecting: 'Connessione diretta…',
    connectingStun: 'Connessione tramite STUN…',
    accept: 'Rispondi',
    decline: 'Rifiuta',
    hangup: 'Riaggancia',
    mute: 'Microfono',
    camera: 'Fotocamera',
    flip: 'Cambia fotocamera',
    close: 'Chiudi',
    directNote: "Connessione diretta: audio e video non passano da nessun server. L'altra persona vedrà il tuo indirizzo IP.",
    stunNote:
      "Questa chiamata usa un server STUN pubblico per trovarvi in rete: vede solo il tuo indirizzo IP, non audio né video. L'altra persona vedrà il tuo IP.",
    failedDirect: 'Connessione diretta non riuscita su questa rete.',
    failedStun: 'Connessione non riuscita nemmeno con STUN: una delle due reti blocca le connessioni dirette.',
    failedCallee: 'Connessione non riuscita. Chi ha chiamato può riprovare usando un server STUN.',
    retryStun: 'Riprova con server STUN',
    retryStunHint: 'Lo STUN vede solo il tuo indirizzo IP per un istante, mai audio o video.',
    mediaError: 'Microfono o fotocamera non disponibili. Controlla i permessi del browser.',
    ended: {
      hangup: 'Chiamata terminata',
      decline: 'Chiamata rifiutata',
      busy: 'Occupato in un’altra chiamata',
      timeout: 'Nessuna risposta',
      failed: 'Connessione persa',
    },
    direct: 'Diretta',
    viaStun: 'Via STUN',
  },
  profile: {
    title: 'Come ti vedono',
    keepProfile: 'Le chat già aperte mantengono il profilo con cui le hai iniziate.',
    sessionNick: (me: string, base: string) =>
      `In questa sessione gli altri ti vedono come ${me}: in zona c'era già un altro «${base}».`,
    tags: (n: number) => `Interessi (max ${n})`,
    updated: 'Aggiornato: chi è in zona vede già il nuovo profilo.',
    update: 'Aggiorna profilo',
    distanceHint: 'Cambia subito chi vedi e chi ti vede. Con chi ha scelto una distanza minore vale la sua.',
    status: 'Stato',
    visibility: 'Visibilità',
    visibleWithin: (km: number) => `Visibile entro circa ${km} km`,
    notVisibleGeo: 'Non visibile: posizione non disponibile',
    starting: 'In avvio…',
    healthy: 'Relay funzionanti',
    presence: 'Presenza',
    inbox: 'Messaggi',
    identity:
      'Identità temporanea: con "Disattiva" la chiave e le chat salvate vengono cancellate, le chat si chiudono e chi è in zona non ti vede più.',
    remember: 'Ricorda le chat su questo dispositivo',
    rememberHint:
      'Chiudendo il browser chat e identità restano salvate e riaprendo riprendi da dove eri. Chi usa questo dispositivo può leggerle. Foto, video e contenuti a tempo non vengono salvati.',
    deactivate: 'Disattiva e chiudi tutte le chat',
  },
  legal: { aria: 'Informazioni legali', privacy: 'Privacy policy', cookie: 'Cookie policy', prefs: 'Preferenze cookie' },
  sys: {
    mutual: 'Interesse reciproco: chat aperta.',
    accepted: 'Richiesta accettata. Potete scrivervi.',
    declined: 'Richiesta rifiutata.',
    closedByPeer: "L'altra persona ha chiuso la chat.",
    youAccepted: 'Hai accettato. Potete scrivervi.',
    sendFailed: 'Invio non riuscito: nessun relay raggiungibile.',
    locationUnavailable: (m: string) => `Posizione non disponibile: ${m}`,
  },
  err: {
    nickShort: 'Il nickname deve avere almeno 2 caratteri.',
    descEmpty: 'La descrizione non può essere vuota.',
    needNick: 'Scegli un nickname (almeno 2 caratteri) prima di attivarti.',
    needDesc: 'Scrivi una descrizione prima di attivarti.',
    noRelays: 'Nessun relay raggiungibile. Controlla la connessione e riprova.',
    otherTab: "DuePassiQui è già attiva in un'altra scheda o finestra di questo browser.",
    geoUnsupported: 'Geolocalizzazione non disponibile su questo browser.',
    geoDenied: 'Permesso posizione negato. Serve per trovare persone in zona.',
    geoUnavailable: (m: string) => `Posizione non disponibile: ${m}`,
    linkNotAllowed: 'Link non consentito.',
    videoNoServer: 'Server non disponibili: video non inviato.',
    photoFallback: 'Server foto non disponibili: inviata versione compressa.',
    canvas: 'Canvas non disponibile.',
    photoConvert: 'Conversione foto non riuscita.',
    photoTooComplex: 'Foto troppo complessa da comprimere.',
    videoInvalid: 'Non è un video MP4/MOV valido.',
    videoDamaged: 'Video danneggiato.',
    videoIncomplete: 'Video incompleto (manca moov).',
    videoUnreadable: 'Video non leggibile.',
    videoDuration: 'Durata del video non valida.',
    videoFormatBrowser: 'Formato video non supportato da questo browser.',
    videoFormat: 'Formato video non supportato (usa MP4, MOV o WebM).',
    videoTooBig: (mb: number, max: number) => `Video troppo grande (${mb} MB, massimo ${max} MB).`,
    videoTooLong: (s: number, max: number) => `Video troppo lungo (${s} s, massimo ${max} s).`,
    fileTooBig: 'File troppo grande.',
    download: (code: number) => `Scaricamento non riuscito (${code}).`,
    oversize: 'Dati oltre la dimensione annunciata.',
    incomplete: 'File incompleto.',
    tampered: 'File alterato (hash diverso).',
    undecryptable: 'File non decifrabile.',
    notImage: "Il file ricevuto non è un'immagine.",
    noMediaServer: 'Nessun server foto disponibile',
    notKept: (what: string) => `${what} non ${what === 'Video' ? 'conservato' : 'conservata'} dopo la chiusura.`,
    notCompleted: (what: string) => `${what} non ${what === 'Video' ? 'completato' : 'completata'}.`,
  },
}

export type Dict = typeof it

const en: Dict = {
  meta: { title: 'DuePassiQui — meet people just a few steps away' },
  lang: { label: 'Language', auto: (l: string) => `Automatic (${l})`, it: 'Italiano', en: 'English' },
  common: {
    now: 'now',
    secAgo: (n: number) => `${n}s ago`,
    minAgo: (n: number) => `${n} min ago`,
    location: 'Location',
    photo: 'Photo',
    video: 'Video',
    timed: (what: string) => `Timed ${what.toLowerCase()}`,
    you: 'You: ',
    distance: 'Distance',
    ad: 'Advertisement',
    cancel: 'Cancel',
  },
  app: {
    pickChat: 'Pick a chat or message someone in your area.',
    multiChat: "You can keep several chats open: you stay visible to everyone while you're active.",
    sections: 'Sections',
    tabPeers: 'Nearby',
    tabChats: 'Chats',
    tabProfile: 'Profile',
    wantsToTalk: 'Would like to talk',
    probing: 'Checking relays…',
    locating: 'Finding location…',
    noLocation: 'Location unavailable',
    online: (ok: number, all: number) => `Available · ${ok}/${all} relays`,
    offline: 'Not visible',
    netZone: 'Area',
    netHealthy: 'Working relays',
    netPresence: 'Presence',
    netListen: 'Listening',
    netInbox: 'Messages',
    updateReady: 'A new version of DuePassiQui is available. Update now?',
  },
  setup: {
    savedChats: (n: number) => (n === 1 ? 'You have a saved chat' : `You have ${n} saved chats`),
    savedChatsHint: 'Resume them with the same identity as before: messages received while the app was closed are retrieved.',
    title: 'Introduce yourself',
    intro:
      "Others only see your nickname, description and interests. No profile photo. Don't use your real name or anything that identifies you.",
    nick: 'Nickname',
    nickPh: 'e.g. Wandering_reader',
    nickMin: (n: number) => `At least ${n} characters.`,
    desc: 'Description',
    descPh: "e.g. Passing through town, up for a coffee and a chat about travel and photography.",
    tags: (n: number) => `Interests (max ${n}, comma-separated)`,
    tagsPh: 'coffee, running, italian',
    tagsTooMany: (n: number) => `Only the first ${n} will be used.`,
    distanceHint:
      "You see and are seen within this distance. With someone who picked a shorter distance, theirs applies: nobody sees you from farther than you chose.",
    advanced: 'Advanced: community relays',
    advancedHint:
      'Public relays are picked automatically based on your area. Here you can add your own or a group\'s relays (one per line, wss://): they are always used, together with the automatic ones. To meet there, others must add them too.',
    relayPh: 'wss://relay.example.org',
    remembered: 'Nickname, description, interests and distance stay saved on this device, even after "Deactivate".',
    resume: 'Resume chats',
    start: 'Make me available',
    howTitle: 'What happens when you go live',
    how1: 'A temporary identity is created and destroyed when you deactivate.',
    how2:
      'If you close the browser without deactivating, your chats stay saved on this device and you pick up where you left off when you reopen the app. You can turn this off in your Profile.',
    how3: (km: number) =>
      `You see who is available within about ${km} km. Only your area (a cell of about 1 km) is shared, never your exact position, and no distance is shown to others.`,
    how4: "Chats are end-to-end encrypted. Relays only see encrypted packets and don't know who is talking to whom.",
    how5:
      "Your area and your conversations go through different relays: whoever sees where you are doesn't see who you talk to. Relays still see your IP address; use a VPN or Tor to hide it.",
    how6:
      "Exact location and photos are shared only inside a chat, and only if you choose to. Photos travel encrypted and the other person never sees your IP.",
    how7: 'You are visible only while the app is open.',
  },
  peers: {
    nickClash: (taken: string, me: string) =>
      `Someone called ${taken} was already in the area: for this session others see you as ${me}.`,
    notVisible: "You're not visible in the area",
    notVisibleHint: 'Open chats keep working. Allow location in your browser settings and try again.',
    retry: 'Try again',
    inZone: 'In your area',
    allInChats: 'Everyone in the area is already in your chats.',
    nobody: (km: number) => `Nobody available within about ${km} km yet.`,
    refresh: 'Listings refresh every 20 seconds. Keep the app open.',
    firstMsgPh: 'First message (optional)',
    sendRequest: 'Send request',
    hide: 'Hide',
    talk: "Let's talk",
  },
  chats: {
    requests: 'Requests',
    decline: 'Decline',
    accept: 'Accept',
    chats: 'Chats',
    active: (n: number) => `${n} active`,
    none: 'No chats yet.',
    noneHint: 'Message someone from the Nearby tab: you can keep several chats open at once.',
    status: {
      outgoing: 'Waiting for a reply',
      incoming: 'Wants to talk',
      active: 'Active chat',
      declined: 'Declined',
      closed: 'Closed',
    },
  },
  chat: {
    back: 'Back to list',
    encrypted: 'End-to-end encrypted',
    waitingAccept: 'Waiting for them to accept',
    inactive: 'Not active',
    menu: 'Menu',
    close: 'Close chat',
    block: 'Block',
    others: 'Other chats',
    visible: (n: number) => `Visible · ${n} nearby`,
    peopleInZone: 'People in the area',
    requestHint: 'Request: open the Chats tab to accept',
    preparingVideo: 'Preparing the video…',
    preparingPhoto: 'Preparing the photo…',
    confirmLocation: 'Share your exact location with this person for 30 minutes?',
    locating: 'Getting your location…',
    howSend: (video: boolean) => (video ? 'How do you want to send the video?' : 'How do you want to send the photo?'),
    normal: 'Normal',
    timedHint:
      'Timed: opens only once and disappears after the chosen seconds (a video stays visible at least for its full length). No app can prevent a screenshot or a photo of the screen.',
    shareLocation: 'Share location',
    sendMedia: 'Send photo or video',
    messagePh: 'Write a message',
    send: 'Send',
    canWriteAfter: 'You can write once they accept.',
    ended: 'Chat ended.',
    delivery: { sending: 'Sending', sent: 'Sent to relays', delivered: 'Delivered', failed: 'Not delivered' },
    retry: 'Not delivered · Retry',
    shared: (what: string) => `Shared ${what.toLowerCase()}`,
    uploading: 'Encrypting and uploading…',
    downloading: (pct: string) => `Downloading and decrypting… ${pct}`,
    unavailable: (what: string) => `${what} not available.`,
    timedSent: (what: string, s: number) => `Timed ${what.toLowerCase()} · ${s} s`,
    sendFailed: 'Sending failed.',
    opened: () => 'Opened',
    notOpened: () => 'Not opened yet',
    seenByMe: (what: string) => `${what} viewed`,
    timedDownloading: (what: string, pct: string) => `Timed ${what.toLowerCase()} · downloading ${pct}`,
    timedLabel: (what: string) => `Timed ${what.toLowerCase()}`,
    tapToView: 'Tap to view (only once)',
    tapToClose: 'Tap to close',
    locExpired: 'Shared location (expired)',
    locValid: (acc: number, until: string) => `Location ±${acc} m · valid until ${until}`,
    openMap: 'Open in map',
    gif: 'Send a GIF',
    gifSearchPh: 'Search GIFs',
    gifTrending: 'Trending',
    gifNone: 'No GIFs found.',
    gifError: 'GIFs are not available right now.',
    gifMore: 'More GIFs',
    gifPrivacy: 'Search goes through GIPHY, which sees what you search for and your IP. The recipient never contacts GIPHY: the GIF arrives encrypted.',
    sendingGif: 'Sending the GIF…',
  },
  groups: {
    created: 'Group created. Invite whoever you like: each person has to accept.',
    invited: (n: string) => `You invited ${n}.`,
    youJoined: 'You joined the group.',
    joined: (n: string) => `${n} joined the group.`,
    declined: (n: string) => `${n} declined the invitation.`,
    removed: (n: string) => `You removed ${n} from the group.`,
    left: (n: string) => `${n} left the group.`,
    gone: (n: string) => `${n} is no longer in the group.`,
    youWereRemoved: 'You were removed from the group.',
    newAdmin: (n: string) => `${n} now manages the group.`,
    youAreAdmin: 'The group manager left: you manage the group now.',
    newGroup: 'New group',
    name: 'Group name',
    namePh: 'e.g. Coffee in the square',
    pick: (max: number) => `Who to invite (up to ${max})`,
    noCandidates: 'Nobody to invite: you need people nearby or open chats.',
    firstMsgPh: 'Invitation message (optional)',
    create: 'Create and invite',
    invitesYou: (by: string) => `${by} invites you to a group`,
    inside: (names: string) => `Members: ${names}`,
    join: 'Join',
    members: (n: number) => (n === 1 ? '1 member' : `${n} members`),
    membersTitle: 'Members',
    pending: 'Invited, waiting',
    admin: 'manager',
    you: 'you',
    remove: 'Remove',
    withdraw: 'Withdraw',
    invite: 'Invite',
    inviteMore: 'Invite more people',
    full: (max: number) => `The group is full (${max} people).`,
    leave: 'Leave group',
    onlyAdminInvites: 'Only the group manager can invite people.',
    how: 'No group server: every message is encrypted and delivered to each member, like a private chat.',
    status: { outgoing: '', incoming: 'Group invitation', active: 'Group', declined: '', closed: "You're no longer in the group" },
    ended: "You're no longer part of the group.",
  },
  call: {
    voice: 'Voice call',
    video: 'Video call',
    startVoice: 'Call',
    startVideo: 'Video call',
    calling: 'Calling…',
    incomingVoice: 'Incoming voice call',
    incomingVideo: 'Incoming video call',
    connecting: 'Connecting directly…',
    connectingStun: 'Connecting via STUN…',
    accept: 'Answer',
    decline: 'Decline',
    hangup: 'Hang up',
    mute: 'Microphone',
    camera: 'Camera',
    flip: 'Switch camera',
    close: 'Close',
    directNote: 'Direct connection: audio and video never go through a server. The other person will see your IP address.',
    stunNote:
      'This call uses a public STUN server to find each other on the network: it only sees your IP address, never audio or video. The other person will see your IP.',
    failedDirect: "A direct connection wasn't possible on this network.",
    failedStun: "Connection failed even with STUN: one of the two networks blocks direct connections.",
    failedCallee: 'Connection failed. The caller can retry using a STUN server.',
    retryStun: 'Retry with a STUN server',
    retryStunHint: 'STUN only sees your IP address for a moment, never audio or video.',
    mediaError: 'Microphone or camera unavailable. Check your browser permissions.',
    ended: {
      hangup: 'Call ended',
      decline: 'Call declined',
      busy: 'Busy on another call',
      timeout: 'No answer',
      failed: 'Connection lost',
    },
    direct: 'Direct',
    viaStun: 'Via STUN',
  },
  profile: {
    title: 'How others see you',
    keepProfile: 'Chats already open keep the profile you started them with.',
    sessionNick: (me: string, base: string) =>
      `In this session others see you as ${me}: someone else called “${base}” was already in the area.`,
    tags: (n: number) => `Interests (max ${n})`,
    updated: 'Updated: people in the area already see your new profile.',
    update: 'Update profile',
    distanceHint: 'Instantly changes who you see and who sees you. With someone who picked a shorter distance, theirs applies.',
    status: 'Status',
    visibility: 'Visibility',
    visibleWithin: (km: number) => `Visible within about ${km} km`,
    notVisibleGeo: 'Not visible: location unavailable',
    starting: 'Starting…',
    healthy: 'Working relays',
    presence: 'Presence',
    inbox: 'Messages',
    identity:
      'Temporary identity: "Deactivate" deletes the key and saved chats, closes your chats and makes you invisible to people in the area.',
    remember: 'Remember chats on this device',
    rememberHint:
      'When you close the browser your chats and identity stay saved, and you pick up where you left off when you reopen. Anyone using this device can read them. Photos, videos and timed content are never saved.',
    deactivate: 'Deactivate and close all chats',
  },
  legal: { aria: 'Legal information', privacy: 'Privacy policy', cookie: 'Cookie policy', prefs: 'Cookie preferences' },
  sys: {
    mutual: 'Mutual interest: chat opened.',
    accepted: 'Request accepted. You can now chat.',
    declined: 'Request declined.',
    closedByPeer: 'The other person closed the chat.',
    youAccepted: 'You accepted. You can now chat.',
    sendFailed: 'Sending failed: no relay reachable.',
    locationUnavailable: (m: string) => `Location unavailable: ${m}`,
  },
  err: {
    nickShort: 'Your nickname needs at least 2 characters.',
    descEmpty: "The description can't be empty.",
    needNick: 'Choose a nickname (at least 2 characters) before going live.',
    needDesc: 'Write a description before going live.',
    noRelays: 'No relay reachable. Check your connection and try again.',
    otherTab: 'DuePassiQui is already active in another tab or window of this browser.',
    geoUnsupported: 'Geolocation is not available in this browser.',
    geoDenied: 'Location permission denied. It is needed to find people in your area.',
    geoUnavailable: (m: string) => `Location unavailable: ${m}`,
    linkNotAllowed: 'Link not allowed.',
    videoNoServer: 'Servers unavailable: video not sent.',
    photoFallback: 'Photo servers unavailable: a compressed version was sent.',
    canvas: 'Canvas not available.',
    photoConvert: 'Photo conversion failed.',
    photoTooComplex: 'Photo too complex to compress.',
    videoInvalid: 'Not a valid MP4/MOV video.',
    videoDamaged: 'Damaged video.',
    videoIncomplete: 'Incomplete video (missing moov).',
    videoUnreadable: 'Unreadable video.',
    videoDuration: 'Invalid video length.',
    videoFormatBrowser: 'Video format not supported by this browser.',
    videoFormat: 'Unsupported video format (use MP4, MOV or WebM).',
    videoTooBig: (mb: number, max: number) => `Video too large (${mb} MB, max ${max} MB).`,
    videoTooLong: (s: number, max: number) => `Video too long (${s} s, max ${max} s).`,
    fileTooBig: 'File too large.',
    download: (code: number) => `Download failed (${code}).`,
    oversize: 'Data exceeds the announced size.',
    incomplete: 'Incomplete file.',
    tampered: 'File altered (hash mismatch).',
    undecryptable: 'File cannot be decrypted.',
    notImage: 'The received file is not an image.',
    noMediaServer: 'No photo server available',
    notKept: (what: string) => `${what} not kept after closing.`,
    notCompleted: (what: string) => `${what} not completed.`,
  },
}

const DICTS: Record<Lang, Dict> = { it, en }
const PREF_KEY = 'duepassiqui.lang'

/** Prima lingua del browser tra quelle supportate; se nessuna, inglese. */
export function browserLang(): Lang {
  const list = navigator.languages?.length ? navigator.languages : [navigator.language]
  for (const l of list) {
    const p = (l || '').toLowerCase().split('-')[0]
    if (p === 'it' || p === 'en') return p
  }
  return 'en'
}

function loadPref(): LangPref {
  try {
    const v = localStorage.getItem(PREF_KEY)
    if (v === 'it' || v === 'en' || v === 'auto') return v
  } catch {
    /* storage non disponibile */
  }
  return 'auto'
}

type LangState = { pref: LangPref; lang: Lang; t: Dict }
const resolve = (pref: LangPref): LangState => {
  const lang = pref === 'auto' ? browserLang() : pref
  return { pref, lang, t: DICTS[lang] }
}

let state = resolve(loadPref())
const listeners = new Set<() => void>()

function apply() {
  document.documentElement.lang = state.lang
  document.title = state.t.meta.title
}

export function setLangPref(pref: LangPref) {
  try {
    localStorage.setItem(PREF_KEY, pref)
  } catch {
    /* ignora */
  }
  state = resolve(pref)
  apply()
  listeners.forEach((f) => f())
}

// Cambio lingua del browser mentre l'app è aperta (solo in modalità automatica).
window.addEventListener('languagechange', () => {
  if (state.pref === 'auto') setLangPref('auto')
})
apply()

/** Dizionario della lingua attiva, per il codice fuori da React (sessione, errori). */
export const tr = (): Dict => state.t
export const currentLang = (): Lang => state.lang

/** Lingua attiva nei componenti React: si aggiornano da soli al cambio lingua. */
export function useI18n() {
  return useSyncExternalStore(
    (f) => (listeners.add(f), () => listeners.delete(f)),
    () => state,
  )
}
