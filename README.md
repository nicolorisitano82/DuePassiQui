# DuePassiQui

PWA per incontrare persone vicine (distanza a scelta: 1, 2, 5, 10 o 20 km). Anonima, senza server proprio, chat cifrate end-to-end.

## Avvio

```bash
npm install
npm run dev      # http://localhost:5173
npm run build    # sito statico in dist/ (pubblicabile su qualunque hosting statico o IPFS)
```

La geolocalizzazione richiede HTTPS (o localhost). Per provare da telefono in rete locale serve un tunnel HTTPS.

In sviluppo la sessione è raggiungibile dalla console come `window.duepassiqui`.

## Come funziona

| Fase | Meccanismo |
|---|---|
| Identità | Coppia di chiavi Nostr generata a ogni attivazione, distrutta alla disattivazione. Nickname obbligatorio (2–24 caratteri, scelto liberamente), visibile nella lista e in chat. |
| Nickname doppio | Se in zona c'è già qualcuno con lo stesso nickname (senza distinzione maiuscole/minuscole), uno dei due, quello con la chiave temporanea "maggiore", aggiunge per la sessione un suffisso casuale di 5 caratteri (es. `Alba-k3x9q`). Si controlla solo per chi rinnova l'annuncio, così i "fantasmi" di sessioni chiuse non fanno cambiare nome. Il nickname salvato non cambia. |
| Verifica relay | All'avvio ogni relay viene provato: quelli di presenza devono rimandare indietro un evento effimero, quelli inbox devono conservare e restituire un gift wrap. |
| Relay di presenza | Scelti con rendezvous hashing sull'area (geohash a 4 caratteri, ~40 km): i primi 3 funzionanti. Tutti nella stessa città usano gli stessi relay senza coordinarsi. |
| Relay inbox | Scelti con rendezvous hashing sulla chiave del destinatario, da un gruppo **disgiunto** da quello di presenza: chi vede la tua zona non vede con chi parli. Ognuno dichiara dove ascolta (`ib` nell'annuncio e nella richiesta di chat, solo relay della lista ufficiale), e si usano sia i primi relay funzionanti sia i primi della classifica teorica: un esito diverso della verifica non separa più due persone. |
| Presenza | Evento effimero kind `20777` con due tag `g`: geohash a 6 caratteri (~1.2 × 0.6 km, la zona) e a 5 caratteri (~5 km, per chi cerca lontano). Contenuto con nickname, descrizione, interessi e distanza scelta `r`. PoW 12 bit, ogni 20 s. Nessuna distanza mostrata (anti-trilaterazione). |
| Distanza | 1, 2, 5, 10 o 20 km, scelta prima di attivarsi e modificabile dal Profilo. Visibilità reciproca: due persone si vedono solo entro la distanza minore tra le due scelte. Fino a 2 km si ascoltano celle da ~1 km, fino a 10 km celle da ~5 km (15–69 celle per richiesta), a 20 km celle da ~20–40 km (poche unità); la distanza esatta tra le celle si filtra sul telefono. |
| Uscita | Annuncio `gone` alla disattivazione e alla chiusura della scheda. |
| Chat | NIP-17 (kind 14 dentro seal + gift wrap NIP-59, cifratura NIP-44). Contenuti accettati solo dopo "Accetta". |
| Consegna | Ogni messaggio ha un `mid`: chi riceve risponde `ack`, chi invia ritenta dopo 15 s (max 3 tentativi), poi mostra "Riprova". I doppioni vengono scartati. |
| Ripresa | Al ritorno in primo piano (dopo 5 s) o al ritorno della rete: nuova iscrizione e nuovo annuncio. I messaggi arrivati nel frattempo restano sui relay inbox. |
| Foto | Ridotta a 2048 px (EXIF rimossi), max 10 MB. |
| Video | MP4, MOV o WebM, max 50 MB e 60 s. Dai file MP4/MOV vengono tolti i metadati (box `udta`, `meta`, `uuid` trasformati in `free` della stessa lunghezza, date azzerate): niente posizione GPS, video identico. |
| Trasporto foto/video | Cifratura AES-256-GCM con chiave casuale, caricamento su Blossom. Link, hash, chiave, IV e tipo viaggiano nel messaggio privato. Chi riceve scarica solo da server noti, verifica hash e dimensione, decifra, controlla che sia davvero un'immagine o un video, conferma con `got`; chi invia cancella il file. Cancellazione comunque dopo 10 min o a fine sessione. |
| A tempo (10/20/30 s) | Si apre una sola volta a schermo intero; resta visibile per i secondi scelti (un video almeno per tutta la sua durata), poi il file viene rilasciato dalla memoria. Uscire dall'app lo distrugge subito. Chi invia non conserva l'anteprima e riceve `seen` all'apertura. Screenshot e registrazioni dello schermo non si possono impedire. |
| GIF | Selettore GIPHY nella chat (tendenze, ricerca, "Powered by GIPHY"), attivo con `gifs.apiKey` in `config.json`. La GIF scelta (versione `downsized`, max 10 MB, solo dalla CDN di GIPHY) viene inviata cifrata via Blossom senza ricompressione, così resta animata; chi riceve non contatta GIPHY. Anche le GIF scelte dalla galleria restano animate. |
| Chiamate | Audio e video WebRTC **diretti** tra i telefoni (DTLS-SRTP), solo in chat accettate. Offerta e risposta (SDP completi) viaggiano nella chat cifrata NIP-17. A livelli: 1) predefinito senza alcun server ICE (indirizzi del dispositivo, IPv6 compreso, e "peer-reflexive"); 2) se non si collega, chi chiama può riprovare con 2 server STUN scelti a caso (lista in `config.ts` o `calls.stunServers` in `config.json`), che vedono solo l'IP; 3) mai TURN. L'altra persona vede il tuo IP: l'interfaccia lo dice prima di chiamare e di rispondere. Un'unica chiamata per volta (le altre ricevono "occupato"); squillo solo con l'app aperta. |
| Gruppi | Fino a 8 persone, invitate tra chi è in zona o in chat; ognuno deve accettare. **Nessun server di gruppo e nessuna chiave condivisa**: ogni messaggio è una busta NIP-17 per ciascun membro, con conferma di ricezione da ognuno (doppia spunta = arrivato a tutti) e reinvio a chi manca; foto e video si caricano una volta su Blossom e si cancellano quando tutti li hanno scaricati. Chi riceve accetta contenuti solo da chi è nell'elenco dei membri. L'elenco lo tiene chi ha creato il gruppo (versione crescente, `g-mem`); se esce, lo gestisce il primo membro rimasto nell'ordine di ingresso, calcolato allo stesso modo da tutti. Chiamate di gruppo: vedi riga seguente. |
| Video adattivo e dispositivi | Ogni telefono regola solo ciò che invia (`src/lib/adapt.ts`): ogni 2 s legge le statistiche WebRTC (banda stimata, pacchetti persi, latenza, limite CPU) e sceglie un gradino tra 720p/2,5 Mbit/s e 180p/100 kbit/s con `RTCRtpSender.setParameters` (risoluzione, fotogrammi, bitrate). Scende subito, risale dopo 8 s di rete buona e mai entro 15 s da una discesa; parte da 480p, più basso con Risparmio dati o 2G/3G. L'audio ha priorità alta. Microfono, fotocamera e altoparlante si scelgono nel Profilo o durante la chiamata (`src/lib/media.ts`): la scelta resta sul dispositivo, il cambio in chiamata usa `replaceTrack` senza rinegoziare, e se il dispositivo salvato è scollegato si usa il predefinito. |
| Chiamate di gruppo | **Solo audio**, fino a 8 persone, **maglia completa**: ogni coppia ha un collegamento WebRTC diretto (DTLS-SRTP), nessun server multimediale, mai TURN. Chi è in chiamata lo annuncia ai membri (`gc-in`) e risponde una volta a chi arriva, così ognuno scopre i presenti senza stato centrale; per ogni coppia offre chi ha la chiave minore (niente offerte incrociate). SDP completi nella chat di gruppo cifrata. Coppie che non si collegano: "Riprova con STUN", coppia per coppia. Si entra e si esce liberamente; gli altri restano collegati. Indicatore di chi parla calcolato in locale. Schermata con la maglia in three.js; si può ridurre e tornare alla chat. Progetto e prossimi passi (video) in `docs/CHIAMATE-DI-GRUPPO.md`. |
| Notifiche | **Locali**, senza server (Profilo → Notifiche, con permesso del browser): messaggi, richieste, inviti ai gruppi, chiamate e squilli di gruppo, solo con l'app in background. Di base dicono solo chi scrive; il testo è un'opzione. Il tocco apre la chat giusta (`public/notify-sw.js`, caricato dal service worker). Limite: arrivano solo finché il sistema tiene viva l'app; ad app sospesa servirebbe il push, che richiede un server. |
| Foto (ripiego) | Se nessun server Blossom risponde: versione ≤ 22 KB dentro il messaggio cifrato. |
| Posizione precisa | Solo in chat, su conferma, con scadenza di 30 min. |
| Persistenza | Con "Ricorda le chat" (predefinito, disattivabile nel Profilo) chiave temporanea, chat, messaggi in sospeso e file da cancellare vengono salvati in `localStorage`. Chiudendo il browser si sparisce dalla zona ma le chat restano aperte; riaprendo l'app riprende da sola, recupera dai relay i messaggi arrivati nel frattempo e reinvia quelli non confermati. Foto, video e contenuti a tempo non vengono salvati. Sessioni salvate più vecchie di 7 giorni vengono scartate. "Disattiva" cancella tutto. |
| Una scheda sola | Web Locks: l'app può essere attiva in una sola scheda per volta, perché due schede con la stessa identità salvata si sovrascriverebbero. |
| Senza posizione | Se la posizione non è disponibile (permesso negato) non si è visibili in zona, ma le chat funzionano; "Riprova" riavvia la geolocalizzazione. |
| Banner | Codice Altervista in `ad.html`, caricato in un iframe `sandbox` senza `allow-same-origin`: origine opaca, nessun accesso a storage, DOM o chiave dell'app. 728×90 su schermi larghi (in cima alla colonna principale), 320×50 sul telefono (sopra la barra a tab), mai dentro le chat. Attivabile da `config.json`. |
| Anteprima social | Meta tag Open Graph/Twitter in `index.html`, immagine `public/og-image.jpg` (1200×630) generata da `design/og-image.html` con `npm run og-image`. |
| Lingua | Italiano e inglese (`src/i18n.ts`). Automatica: la prima lingua del browser tra le due (`navigator.languages`), altrimenti inglese; segue i cambi di lingua del browser. Scelta manuale nel Profilo e nella schermata iniziale, ricordata sul dispositivo. Dizionari tipizzati: una chiave inglese mancante blocca la build. I messaggi di sistema nelle chat restano nella lingua in cui sono stati scritti. |
| Consenso cookie | Iubenda (widget embed), attivabile da `config.json` con `widgetId` (solo UUID: l'URL lo costruisce l'app). Consenso rilevato via TCF (`__tcfapi`) o API Iubenda; gli annunci si caricano solo dopo la scelta. È l'unico script di terze parti nella pagina dell'app. |

Parametri e liste di relay/server in [src/lib/config.ts](src/lib/config.ts), scelta e verifica relay in [src/lib/relays.ts](src/lib/relays.ts), foto in [src/lib/blossom.ts](src/lib/blossom.ts), protocollo in [src/lib/protocol.ts](src/lib/protocol.ts), logica in [src/lib/session.ts](src/lib/session.ts).

## Chi vede cosa

| Chi | Vede | Non vede |
|---|---|---|
| Relay di presenza | IP, zona di ~1 km, nickname, descrizione | Con chi parli |
| Relay inbox | IP, chiave temporanea del destinatario, pacchetti cifrati | Zona, mittente, contenuti |
| Server Blossom | IP di chi carica e di chi scarica, dato cifrato | Contenuto della foto |
| L'altra persona | Quello che scrivi o condividi; il tuo IP solo durante una chiamata | Il tuo IP (fuori dalle chiamate) |
| Chi usa il tuo dispositivo | Con "Ricorda le chat" attivo: chat salvate e chiave temporanea | Foto, video, contenuti a tempo |
| Rete pubblicitaria (Altervista/Google) | IP, sito, dispositivo; con il consenso, profilazione pubblicitaria | Chat, chiave, posizione, nickname |
| Iubenda (se attivo) | IP, scelte sul consenso; tecnicamente potrebbe leggere la pagina | — |

## Limiti noti

- I relay vedono l'IP: dal browser non si può nascondere. Usare VPN o Tor.
- Il relay su cui pubblichi la presenza conosce la tua zona di ~1 km: è il prezzo di farsi trovare.
- Le liste `PRESENCE_POOL` / `INBOX_POOL` devono essere uguali per tutti: cambiarle equivale a cambiare protocollo. Se due persone ottengono esiti diversi dalla verifica dei relay (rete locale che ne blocca uno), possono finire su relay diversi; i relay di comunità aggiunti a mano sono usati sempre.
- Visibile solo con l'app aperta: niente background né notifiche push.
- Il blocco vale solo per la sessione (le chiavi cambiano a ogni attivazione).
- Nessuna mesh Bluetooth (non disponibile sul web). Per averla: incapsulare con Capacitor.
- Fiducia nel codice servito: pubblicare la build statica su IPFS con hash verificabile.
