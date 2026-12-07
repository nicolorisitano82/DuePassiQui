# DuePassiQui Bot SDK

Porta la tua attività su DuePassiQui con un bot che risponde ai clienti. Funziona per bar, ristoranti,
negozi, parrucchieri, palestre, musei, B&B e servizi.

Chi apre l'app vicino a te trova la tua attività nella sezione **Attività in zona**. Con un tocco ti
scrive, e il bot risponde subito. Può mandare il menu o il catalogo, gli orari, la posizione e le
risposte rapide.

- **Senza server e senza account.** Il bot è un programma Node che parla con i relay Nostr, come
  l'app. Le chat sono cifrate da un capo all'altro (NIP-17).
- **Sempre riconoscibile come attività.** Le attività hanno un tipo di annuncio proprio. Non
  compaiono mai tra le persone.
- **Solo chi ti scrive.** Il bot non può aprire chat né mandare messaggi a chi non gli ha scritto.
  Ogni cliente può nasconderlo, bloccarlo o segnalarlo.
- **Posizione approssimata.** Esce solo la cella di ~1 km, come per le persone. L'indirizzo lo
  scrivi tu, se vuoi.

## Requisiti

Node 22 o più recente.

## Installazione

Dalla cartella `sdk/` del repository:

```bash
npm install
```

```bash
npm run build
```

## Esempio minimo

```js
import { Bot } from 'duepassiqui-bot'

const bot = new Bot({
  dataDir: './dati-bot', // chiave e stato: tienili, sono l'identità dell'attività
  business: {
    name: 'Caffè Aurora',
    description: 'Colazioni, pranzi veloci e aperitivi.',
    kind: 'bar', // bar, food, shop, beauty, health, sport, culture, lodging, service, other
    address: 'Via Esempio 12',
    hours: '7–20, chiuso lunedì',
    tags: ['colazione', 'aperitivo'],
  },
  location: { lat: 45.4642, lon: 9.19 },
  radiusKm: 2, // 1, 2, 5, 10, 20
  catalog: {
    title: 'Menu',
    sections: [{ n: 'Caffetteria', items: [{ n: 'Espresso', p: '1,20 €' }, { n: 'Cappuccino', p: '1,60 €' }] }],
  },
  quickReplies: ['Menu', 'Orari', 'Dove siete'],
  greeting: (chat) => `Ciao ${chat.name}! Come posso aiutarti?`,
})

bot
  .hears(['menu', 'prezzi'], (chat) => chat.sendCatalog())
  .hears('orari', (chat) => chat.reply('Aperti dalle 7 alle 20, chiusi il lunedì.'))
  .hears(['dove', 'indirizzo'], (chat) => chat.sendLocation())

bot.on('message', (chat, msg) => {
  // Tutto ciò che `hears` non gestisce: collega qui un operatore, un gestionale, un modello linguistico…
  if (msg.kind === 'text') chat.reply('Non ho capito: scegli una delle opzioni qui sotto.')
})

await bot.start()
process.on('SIGINT', async () => (await bot.stop(), process.exit(0)))
```

L'esempio completo, con prenotazione del tavolo, è [examples/bar.mjs](examples/bar.mjs).

## API

### `new Bot(options)`

| Opzione | |
|---|---|
| `dataDir` | Cartella per `key.json` (chiave segreta e biglietto d'ingresso) e `state.json` (clienti, messaggi già visti). |
| `business` | `name` (2–24 caratteri), `description` (fino a 280), `kind`, `address?`, `hours?` (80 caratteri al massimo l'uno), `tags?` (fino a 5). |
| `location` | `{ lat, lon }` dell'attività. |
| `radiusKm` | Entro quanti km farti trovare. Ti vede chi è entro la sua distanza e la tua. |
| `catalog` | Listino predefinito per `chat.sendCatalog()`. |
| `greeting` | Primo messaggio a ogni cliente: una stringa, oppure `(chat) => string \| { text, quick }`. |
| `quickReplies` | Risposte rapide predefinite: fino a 6, di 40 caratteri al massimo l'una. |
| `relays` | Solo per le prove: un elenco di relay al posto di quelli pubblici. |
| `log` | Funzione di log, oppure `false` per silenziarlo. |

### Bot

- `start()`: alla prima volta crea la chiave e il biglietto d'ingresso, che richiede qualche secondo
  di calcolo. Poi verifica i relay e annuncia l'attività in zona ogni 20 secondi. Si annuncia
  subito anche quando arriva qualcuno di nuovo.
- `stop()`: annuncia l'uscita, così l'attività sparisce subito dagli elenchi, poi salva lo stato.
- `hears(match, handler)`: risposta automatica. `match` può essere una parola, un elenco di parole
  (senza distinzione di maiuscole e accenti) o una RegExp. Vince il primo che corrisponde.
- `chat(pubkey)`: la chat aperta con un cliente, per scrivergli più tardi.
- `openChats`: le chat aperte.
- Eventi:
  - `chat`: un cliente nuovo ha scritto. Il bot ha già accettato e salutato.
  - `message (chat, msg)`: un messaggio che `hears` non ha gestito.
  - `closed (chat)`: il cliente ha chiuso la chat.
  - `ready`, `error`.

### Chat

- `reply(text, { quick })`: invia un testo. `quick` è un elenco di risposte rapide. Se manca, il bot
  usa `quickReplies`. Con `false` non le mostra.
- `sendCatalog(catalog?)`: invia il listino.
  - Struttura: `{ title, sections: [{ n, items: [{ n, p?, d? }] }], note? }`.
  - Limiti: 12 sezioni e 120 voci in tutto.
- `sendLocation({ lat?, lon?, acc?, minutes? })`: invia la posizione, quella dell'attività se non
  ne indichi un'altra. Resta visibile per `minutes` minuti (60 se non lo indichi).
- `sendPhoto(jpeg)`: invia una foto piccola, già compressa, di 16 KB al massimo.
- `close()`: chiude la chat. Il cliente può riscrivere quando vuole.
- `name` e `description`: il profilo del cliente.

### Messaggi in arrivo

`msg.kind` può essere:

- `text`: con `text`.
- `location`: con `lat`, `lon` e `acc`.
- `photo`: una foto piccola, con `dataUrl`.
- `media`: un file grande con il suo `mime`. L'SDK non lo scarica.
- `meet`: una proposta d'incontro, con `place` e `at`.

## Come funziona

- L'annuncio dell'attività è un evento Nostr effimero di tipo 20778.
  - Contiene il profilo, la cella geohash e i relay dove il bot riceve.
  - Costa una proof-of-work di 16 bit, contro lo spam, e richiede il biglietto d'ingresso della chiave.
  - L'app lo cerca sugli stessi relay delle persone, scelti dalla zona.
- Le chat usano lo stesso protocollo delle chat tra persone, con due differenze: il bot accetta da
  solo, e i messaggi possono portare risposte rapide (`qr`) o un listino (`menu`).
- Dopo un riavvio il bot riprende le chat aperte: chiave e stato sono in `dataDir`.

## Prove senza pubblicare niente

Avvia un relay locale:

```bash
docker run -d --rm --name dpq-relay -p 7777:8080 scsibug/nostr-rs-relay:0.8.13
```

Avvia il bot di esempio su quel relay:

```bash
BOT_RELAY=ws://localhost:7777 npm run example
```

Avvia l'app in sviluppo con `npm run dev` dalla radice del repository. Poi, nella console del
browser, imposta `localStorage['duepassiqui.devRelay'] = 'ws://localhost:7777'` e ricarica la pagina.
