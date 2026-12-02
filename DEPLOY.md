# Pubblicare DuePassiQui su Altervista

Indirizzo previsto: **https://duepassiqui.altervista.org**

L'app è un sito statico (HTML, JS, CSS): non usa PHP né database. Basta copiare i file.

## 1. Preparare il pacchetto

```bash
npm run release
```

Crea `release/duepassiqui-altervista.zip` con il contenuto di `dist/`:

| File | A cosa serve |
|---|---|
| `index.html` | La pagina dell'app |
| `assets/` | Codice e stile (nomi con hash: cambiano a ogni versione) |
| `sw.js`, `workbox-*.js` | Service worker: app installabile e utilizzabile anche con rete scarsa |
| `manifest.webmanifest`, `icon*.png`, `icon.svg` | Nome, colori e icone per "Aggiungi a schermata Home" |
| `.htaccess` | Forza HTTPS, tipi corretti, nessuna cache su pagina, service worker e configurazione |
| `config.json` | Banner e consenso cookie: si modifica direttamente sul server, senza ricompilare |
| `ad.html` | Il banner Altervista, caricato dall'app in un riquadro isolato |
| `og-image.jpg` | Immagine di anteprima quando il link viene condiviso (WhatsApp, Telegram, Facebook, X…) |

> `.htaccess` inizia con un punto: su Mac e Windows è un file **nascosto**. Se carichi i file uno per uno,
> attiva la visualizzazione dei file nascosti, altrimenti resta fuori.

## 2. Creare il sito

1. Registra il sito `duepassiqui` su altervista.org (sito, non blog WordPress).
2. Nel pannello di controllo verifica che **HTTPS** sia attivo per il sito.
   Senza HTTPS l'app non funziona: il browser blocca posizione, cifratura e service worker.

## 3. Caricare i file

Carica il **contenuto** dello zip (non la cartella che lo contiene) nella cartella principale del sito,
con il file manager del pannello oppure via FTP.

- FTP (es. FileZilla): di solito host `ftp.duepassiqui.altervista.org`, utente `duepassiqui`, password
  dell'account. Controlla i dati esatti nel pannello.
- Se nella cartella principale c'è già un `index.php` o un `index.html` di benvenuto di Altervista,
  **cancellalo** prima: un `index.php` può avere la precedenza sul nostro `index.html`.

Struttura finale sul server:

```
/
├── .htaccess
├── index.html
├── manifest.webmanifest
├── sw.js
├── workbox-xxxxxxxx.js
├── icon.svg
├── icon-192.png
├── icon-512.png
└── assets/
    ├── index-xxxxxxxx.js
    ├── index-xxxxxxxx.css
    └── workbox-window.prod.es5-xxxxxxxx.js
```

## 4. Verificare

1. Apri **http**://duepassiqui.altervista.org: deve passare da solo a **https**.
2. Sul telefono: nickname, descrizione, distanza, "Rendimi disponibile", consenti la posizione.
3. Installa l'app: Safari → Condividi → "Aggiungi a schermata Home"; Chrome → menu → "Installa app".

Se dopo il caricamento compare una pagina bianca o un errore:

| Sintomo | Causa probabile | Cosa fare |
|---|---|---|
| Da http non passa a https | Altervista ignora redirect e intestazioni del `.htaccess` (verificato) | Nessuna azione: lo fa la pagina stessa con un piccolo script. Se nel pannello c'è un'opzione "forza HTTPS", attivala |
| Errore 500 | Il server non accetta una riga di `.htaccess` | Rinomina `.htaccess` in `htaccess.txt` e riprova; poi segnalami l'errore |
| Il sito non si apre in https / redirect infinito | HTTPS non attivo sul sito | Attiva HTTPS nel pannello; nel frattempo togli il blocco `mod_rewrite` dal `.htaccess` |
| Pagina di benvenuto di Altervista | `index.php` di default ancora presente | Cancellalo |
| Pagina bianca | Mancano `assets/` o sono in una sottocartella sbagliata | Ricontrolla la struttura sopra |

> Se Altervista aggiunge banner o script propri alla pagina, verifica che l'app funzioni comunque e
> fammelo sapere: in caso contrario si valuta un hosting statico (es. GitHub Pages, Cloudflare Pages).

## 5. Banner e consenso cookie (`config.json`)

```json
{
  "banner": { "enabled": true, "desktopSize": "728X90", "mobileSize": "320X50" },
  "iubenda": { "enabled": true, "widgetId": "b56e0865-1bcb-4ea9-b057-2acf187b74de", "cookiePolicyId": 60306337 },
  "gifs": { "enabled": false, "apiKey": "", "rating": "pg" }
}
```

- **Banner on/off:** `"banner": { "enabled": false }` e salva. Vale dal prossimo caricamento della pagina.
- **Formati:** `728X90` su schermi larghi, `320X50` (o `300X250`) sui telefoni. Altervista non serve
  728×90 né 2×2 sui telefoni.
- **Iubenda:** `widgetId` è l'ID nello script che Iubenda ti dà
  (`https://embeds.iubenda.com/widgets/<widgetId>.js`). L'app carica solo quell'indirizzo: nel file
  va messo l'ID, non lo script. Con `"enabled": false` Iubenda non viene caricato.
- **Gli annunci partono solo dopo la scelta sul consenso** (accetta, rifiuta o personalizza).
- `cookiePolicyId` è facoltativo: se lo inserisci (numero della tua privacy policy Iubenda) compaiono
  anche i link "Privacy policy" e "Cookie policy". "Preferenze cookie" c'è sempre.

### Da sistemare nel pannello Iubenda

1. **Attiva il TCF (IAB Transparency & Consent Framework)** nella Cookie Solution. Oggi il widget non
   lo espone, e gli annunci Altervista (Google Ad Manager) leggono il consenso solo da lì: senza, in
   Europa gli annunci saranno pochi o non personalizzati.
2. **Pulsante fluttuante e barra in basso:** il widget mostra un pulsante tondo in basso a destra e una
   barra "Informativa sulla raccolta / Le tue preferenze". Sul telefono finiscono sopra la barra a tab
   dell'app. Conviene disattivare il pulsante fluttuante (l'app ha già "Preferenze cookie" nel Profilo)
   o spostarlo in alto.
3. Il widget aggiunge in fondo alla pagina un **widget "privacy USA"** e un **piè di pagina legale**.
   L'app li nasconde (allungavano la pagina e spostavano chat e tab sul telefono): conviene disattivarli
   anche nel pannello. Privacy policy, cookie policy e preferenze restano nei link dell'app.
4. Imposta il dominio `duepassiqui.altervista.org` tra i siti autorizzati del widget.
5. **Lingue del banner:** l'app è in italiano e inglese (in base al browser). Il banner del consenso
   invece è nella lingua configurata su Iubenda: aggiungi l'inglese nel pannello del widget, così chi usa
   l'app in inglese vede anche il consenso in inglese.

Il banner pubblicitario gira isolato: non può leggere chat, chiave o posizione. Iubenda invece gira nella
pagina (serve per mostrare il consenso), quindi è l'unico codice esterno con accesso all'app.

### GIF (GIPHY)

1. Crea un'app gratuita su developers.giphy.com (tipo **API**) e copia la chiave.
2. In `config.json`: `"gifs": { "enabled": true, "apiKey": "LA_TUA_CHIAVE", "rating": "pg" }`.
   `rating`: `g`, `pg` (predefinito), `pg-13` o `r`.
3. Nella chat compare il pulsante **GIF**: tendenze, ricerca, "Powered by GIPHY".

Solo chi invia contatta GIPHY (ricerca e anteprime). La GIF scelta viene scaricata e inviata cifrata via
Blossom come una foto: chi riceve non contatta GIPHY. La chiave è visibile nel codice della pagina (come
per ogni app web che usa GIPHY): è una chiave pubblica con limiti di uso, non un segreto.

### Chiamate

Attive di default (`"calls": { "enabled": true, "stunServers": [] }`). Audio e video vanno diretti tra i
telefoni; se la connessione diretta non riesce, chi chiama può riprovare con un server STUN (vede solo
l'IP). `stunServers` vuoto = lista pubblica a rotazione; per usare uno STUN proprio:
`"stunServers": ["stun:stun.tuodominio.it:3478"]`. Con `"enabled": false` i pulsanti di chiamata spariscono.

## 6. Anteprima nei social

`index.html` contiene i meta tag Open Graph e Twitter con titolo, descrizione e `og-image.jpg`
(1200×630). Gli indirizzi sono assoluti (`https://duepassiqui.altervista.org/…`): se cambia il dominio,
vanno aggiornati in `index.html`.

- Per controllare l'anteprima dopo la pubblicazione: Facebook Sharing Debugger
  (developers.facebook.com/tools/debug) o un qualsiasi controllo Open Graph.
- WhatsApp e Telegram tengono in cache l'anteprima: dopo una modifica può servire qualche ora.
- L'immagine si modifica in `design/og-image.html` e si rigenera con `npm run og-image` (serve Chrome).

## 7. Aggiornare

1. `npm run release`
2. Carica il nuovo contenuto dello zip, sovrascrivendo i file.
3. Cancella dal server i vecchi file in `assets/` (quelli con hash diverso): non servono più.

Chi ha l'app aperta o installata vede "È disponibile una nuova versione di DuePassiQui. Aggiornare ora?".

## Nota sul protocollo

Gli annunci di presenza usano l'identificativo `duepassiqui-v1` e le liste di relay in `src/lib/config.ts`.
Tutte le copie dell'app devono avere gli stessi valori per vedersi: non cambiarli tra una versione e l'altra
senza aggiornare tutti.
