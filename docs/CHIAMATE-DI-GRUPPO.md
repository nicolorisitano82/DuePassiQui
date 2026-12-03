# Chiamate di gruppo — progetto

> **Stato:** i punti 1 e 2 sono implementati in `src/lib/groupCalls.ts`: audio fino a 8 persone e
> video fino a 4, in maglia. I nomi effettivi dei messaggi sono `gc-in` (sono dentro, oppure
> "ricollegati a me", con STUN se richiesto), `gc-out`, `gc-offer`, `gc-ans` e `gc-cam` (fotocamera
> accesa o spenta). Il canale video si negozia sempre, vuoto a fotocamera spenta: accendere e
> spegnere è un `replaceTrack`, senza rinegoziare. Il tetto di qualità scende con il numero di
> collegamenti (`VideoAdapter.setTop`: 720p con 1, 480p con 2, 360p con 3). Restano da fare il
> video solo di chi parla e l'instradamento da un membro.

Requisito fisso: **tutto decentralizzato**. Niente server multimediali (SFU, MCU), niente TURN.
Audio e video vanno da telefono a telefono. Il solo aiuto esterno ammesso, come per le chiamate a
due, è uno STUN facoltativo, che vede per un istante l'indirizzo IP e mai audio o video.

## 1. Cosa esiste già e si riusa

- **Segnalazione:** offerta e risposta WebRTC viaggiano nella chat cifrata NIP-17 (`call`, `call-ans`,
  `call-end`), con SDP completi senza trickle. Nei gruppi la stessa busta va a ciascun membro.
- **Connessione a livelli** (`src/lib/calls.ts`): prima diretta con `iceServers: []`, poi STUN se
  chi chiama lo chiede, mai TURN.
- **Elenco membri verificato** (`g-mem`): ogni messaggio di chiamata si accetta solo da un
  membro del gruppo.
- **Scena di attesa three.js:** mostra già relay, collegamento diretto e STUN. Si estende a N sfere.

## 2. Architettura: maglia completa (full mesh)

Ogni partecipante apre una `RTCPeerConnection` con ciascuno degli altri.

```
      A ─── B
      │ ╲ ╱ │
      │  ╳  │        4 persone = 6 collegamenti diretti
      │ ╱ ╲ │        ognuno invia 3 copie del proprio audio/video
      C ─── D
```

- **Senza server:** è l'unica topologia possibile senza un nodo centrale.
- **Senza un punto di guasto:** se una persona esce, gli altri restano collegati tra loro.
- **Cifratura:** resta quella di serie, DTLS-SRTP, punto a punto. Nessuno nel mezzo può decifrare.

### Limiti reali (banda in uscita dal telefono)

| Persone | Collegamenti per telefono | Solo audio (Opus ~32 kbit/s) | Video 360p (~350 kbit/s) |
|---|---|---|---|
| 3 | 2 | ~64 kbit/s | ~0,7 Mbit/s |
| 4 | 3 | ~96 kbit/s | ~1 Mbit/s |
| 6 | 5 | ~160 kbit/s | ~1,8 Mbit/s |
| 8 | 7 | ~224 kbit/s | ~2,5 Mbit/s (troppo su 4G debole) |

Proposta:
- **Audio:** fino a 8 persone, cioè tutto il gruppo (`MAX_GROUP_MEMBERS`).
- **Video:** fino a 4 persone. Oltre, la chiamata parte solo audio, oppure il video scende a
  180p/15 fps: una codifica per collegamento, con `maxBitrate` impostato dal mittente con
  `RTCRtpSender.setParameters` in base al numero di collegamenti.

## 3. Protocollo (nuovi payload, sempre dentro NIP-17)

| Payload | Da → a | Contenuto |
|---|---|---|
| `gcall` | chi avvia → tutti | `gid`, `cid` (id chiamata), `video` |
| `gcall-join` | chi entra → tutti i presenti | `gid`, `cid` |
| `gcall-offer` | vedi la regola sotto | `gid`, `cid`, `sdp`, `stun` |
| `gcall-ans` | → chi ha offerto | `gid`, `cid`, `sdp` |
| `gcall-leave` | → tutti i presenti | `gid`, `cid` |

- **Chi offre, senza scontri:** per ogni coppia offre la persona con la chiave minore. Le due
  parti lo calcolano allo stesso modo, quindi non partono due offerte incrociate e non serve
  coordinamento.
- **Entrata a chiamata in corso:** chi entra manda `gcall-join` a tutti. Ogni coppia nuova
  segue la regola delle chiavi. Chi è già dentro non deve rinegoziare con gli altri.
- **Chi è presente:** ognuno tiene la propria lista, aggiornata da `gcall-join` e `gcall-leave`
  e dalla caduta del collegamento (`connectionState` `failed` o `closed`). Non c'è uno stato
  centrale.
- **Coppie che non si collegano:** con NAT simmetrici, A può vedere B e C mentre B e C non si
  vedono. L'interfaccia lo mostra per persona ("non raggiungibile"), con "Riprova con STUN" per
  quella coppia. Mai TURN.

## 4. Riduzione del carico, sempre senza server

1. **Video solo di chi parla:** con molte persone si mandano a ciascuno le miniature e il
   video pieno solo di chi parla, usando `RTCRtpSender.setParameters` (`active`) e
   l'analisi audio locale. Si fa per collegamento, senza alcun nodo centrale.
2. **Simulcast verso più persone:** non serve. Nella maglia ogni collegamento ha già la sua
   codifica.
3. **Instradamento da un membro** (opzione futura, da valutare): un partecipante con buona banda
   (Wi-Fi) può inoltrare i flussi degli altri, come una SFU fatta da un membro del gruppo.
   Resta decentralizzato perché è un pari scelto dal gruppo, ma va cifrato di nuovo da capo a
   capo con *Encoded Transforms* (`RTCRtpScriptTransform`), altrimenti chi inoltra vedrebbe audio
   e video. Il supporto sui browser è ancora parziale: Safari sì, Chrome con l'API equivalente.
   Va considerato solo oltre i 4 partecipanti in video.

## 5. Privacy

- **Indirizzo IP:** in maglia ogni partecipante vede l'IP di tutti gli altri. Va detto prima di
  entrare, come nelle chiamate a due: "Le persone nella chiamata vedranno il tuo indirizzo IP".
- **Ingresso:** entrare in chiamata è sempre una scelta, con un pulsante "Entra". Non si
  risponde in automatico.
- **Persone bloccate:** con chi hai bloccato non si apre nessun collegamento.

## 6. Interfaccia

- Griglia con 1–4 riquadri. Il riquadro di chi parla si illumina, rilevato con l'analisi audio
  locale.
- Chi non ha il video attivo compare come la sua sfera three.js, che pulsa con la voce.
- In attesa: la scena three.js con N sfere e linee che si accendono man mano che i collegamenti
  diretti si stabiliscono, coppia per coppia.
- Nella chat del gruppo, una barra "Chiamata in corso · 3 persone · Entra".

## 7. Ordine di sviluppo proposto

1. Chiamata di gruppo **solo audio** fino a 8 persone, in maglia, con entrata e uscita libere.
2. Video fino a 4 persone, con banda adattata al numero di collegamenti.
3. Indicatore di chi parla e video solo di chi parla.
4. Da valutare: instradamento da un membro con cifratura da capo a capo (Encoded Transforms).

Prima di sviluppare il punto 1 va misurato su telefoni veri quanto spesso la connessione
diretta riesce in 3–4 persone (Wi-Fi e 4G). In una maglia una sola coppia che non si collega
lascia la chiamata a metà.
