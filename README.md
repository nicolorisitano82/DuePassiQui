# Locate

PWA per incontrare persone vicine (raggio ~1 km). Anonima, senza server proprio, chat cifrate end-to-end.

## Avvio

```bash
npm install
npm run dev      # http://localhost:5173
npm run build    # sito statico in dist/ (pubblicabile su qualunque hosting statico o IPFS)
```

La geolocalizzazione richiede HTTPS (o localhost). Per provare da telefono in rete locale serve un tunnel HTTPS.

In sviluppo la sessione è raggiungibile dalla console come `window.locate`.

## Come funziona

| Fase | Meccanismo |
|---|---|
| Identità | Coppia di chiavi Nostr generata a ogni attivazione, distrutta alla disattivazione. |
| Verifica relay | All'avvio ogni relay viene provato: quelli di presenza devono rimandare indietro un evento effimero, quelli inbox devono conservare e restituire un gift wrap. |
| Relay di presenza | Scelti con rendezvous hashing sull'area (geohash a 4 caratteri, ~40 km): i primi 3 funzionanti. Tutti nella stessa città usano gli stessi relay senza coordinarsi. |
| Relay inbox | Scelti con rendezvous hashing sulla chiave del destinatario, da un gruppo **disgiunto** da quello di presenza: chi vede la tua zona non vede con chi parli. |
| Presenza | Evento effimero kind `20777`, tag `g` = geohash a 6 caratteri (~1.2 × 0.6 km), PoW 12 bit, ogni 20 s. Ascolto della propria cella + 8 vicine. Nessuna distanza mostrata (anti-trilaterazione). |
| Uscita | Annuncio `gone` alla disattivazione e alla chiusura della scheda. |
| Chat | NIP-17 (kind 14 dentro seal + gift wrap NIP-59, cifratura NIP-44). Contenuti accettati solo dopo "Accetta". |
| Consegna | Ogni messaggio ha un `mid`: chi riceve risponde `ack`, chi invia ritenta dopo 15 s (max 3 tentativi), poi mostra "Riprova". I doppioni vengono scartati. |
| Ripresa | Al ritorno in primo piano (dopo 5 s) o al ritorno della rete: nuova iscrizione e nuovo annuncio. I messaggi arrivati nel frattempo restano sui relay inbox. |
| Foto | Ridotta a 2048 px (EXIF rimossi), cifrata AES-256-GCM con chiave casuale, caricata su Blossom. Link, hash, chiave e IV viaggiano nel messaggio privato. Chi riceve scarica solo da server noti, verifica hash e dimensione, decifra, conferma con `got`; chi invia cancella il file. Cancellazione comunque dopo 10 min o a fine sessione. |
| Foto (ripiego) | Se nessun server Blossom risponde: versione ≤ 22 KB dentro il messaggio cifrato. |
| Posizione precisa | Solo in chat, su conferma, con scadenza di 30 min. |

Parametri e liste di relay/server in [src/lib/config.ts](src/lib/config.ts), scelta e verifica relay in [src/lib/relays.ts](src/lib/relays.ts), foto in [src/lib/blossom.ts](src/lib/blossom.ts), protocollo in [src/lib/protocol.ts](src/lib/protocol.ts), logica in [src/lib/session.ts](src/lib/session.ts).

## Chi vede cosa

| Chi | Vede | Non vede |
|---|---|---|
| Relay di presenza | IP, zona di ~1 km, descrizione | Con chi parli |
| Relay inbox | IP, chiave temporanea del destinatario, pacchetti cifrati | Zona, mittente, contenuti |
| Server Blossom | IP di chi carica e di chi scarica, dato cifrato | Contenuto della foto |
| L'altra persona | Quello che scrivi o condividi | Il tuo IP |

## Limiti noti

- I relay vedono l'IP: dal browser non si può nascondere. Usare VPN o Tor.
- Il relay su cui pubblichi la presenza conosce la tua zona di ~1 km: è il prezzo di farsi trovare.
- Le liste `PRESENCE_POOL` / `INBOX_POOL` devono essere uguali per tutti: cambiarle equivale a cambiare protocollo. Se due persone ottengono esiti diversi dalla verifica dei relay (rete locale che ne blocca uno), possono finire su relay diversi; i relay di comunità aggiunti a mano sono usati sempre.
- Visibile solo con l'app aperta: niente background né notifiche push.
- Il blocco vale solo per la sessione (le chiavi cambiano a ogni attivazione).
- Nessuna mesh Bluetooth (non disponibile sul web). Per averla: incapsulare con Capacitor.
- Fiducia nel codice servito: pubblicare la build statica su IPFS con hash verificabile.
