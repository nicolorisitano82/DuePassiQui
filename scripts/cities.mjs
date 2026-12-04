// Genera le pagine SEO per città (public/citta/*.html), l'indice e la sitemap.
// Ogni pagina ha testo proprio (quartieri, università, raggio consigliato, consiglio locale):
// pagine quasi uguali per città diverse sarebbero penalizzate dai motori di ricerca.
// Uso: node scripts/cities.mjs (lo esegue anche `npm run release`).
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { execSync } from 'node:child_process'

const SITE = 'https://duepassiqui.altervista.org'
// Data della sitemap: quella dell'ultimo commit, non di oggi, così la build è identica ovunque e
// in qualunque giorno (build verificabile). SOURCE_DATE la può fissare a mano.
const TODAY = (() => {
  if (process.env.SOURCE_DATE) return process.env.SOURCE_DATE
  try {
    return execSync('git log -1 --format=%cs', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim() || new Date().toISOString().slice(0, 10)
  } catch {
    return new Date().toISOString().slice(0, 10)
  }
})()

const CITIES = [
  {
    slug: 'milano', name: 'Milano', region: 'Lombardia', km: 5,
    zones: ['Navigli', 'Brera', 'Isola', 'Porta Venezia', 'NoLo'],
    unis: ['Statale', 'Politecnico', 'Bocconi', 'Bicocca'],
    intro: 'A Milano si corre sempre, ma la sera i Navigli, Porta Venezia e Isola si riempiono di persone che hanno voglia di fermarsi a parlare.',
    tip: 'Con 5 km da Duomo copri quasi tutto il centro; se sei in zona Bicocca o Città Studi, 2 km bastano per restare tra chi è davvero a due passi.',
  },
  {
    slug: 'roma', name: 'Roma', region: 'Lazio', km: 5,
    zones: ['Trastevere', 'Monti', 'Pigneto', 'San Lorenzo', 'Testaccio'],
    unis: ['Sapienza', 'Roma Tre', 'Tor Vergata'],
    intro: 'Roma è grande e dispersiva: trovare qualcuno con cui bere qualcosa a Trastevere o a San Lorenzo, adesso, è più facile se sai chi c’è intorno.',
    tip: 'La città è estesa: scegli 2 km nei quartieri della movida, 10 km se ti sposti in motorino tra Testaccio e Pigneto.',
  },
  {
    slug: 'napoli', name: 'Napoli', region: 'Campania', km: 5,
    zones: ['Chiaia', 'Vomero', 'Centro storico', 'Lungomare', 'Mergellina'],
    unis: ['Federico II', 'L’Orientale', 'Parthenope'],
    intro: 'A Napoli si fa amicizia ovunque, dai baretti di Chiaia alle piazze del centro storico. DuePassiQui ti dice chi è disponibile adesso, a pochi passi.',
    tip: 'Tra Vomero e centro ci sono salite e funicolari: 2-5 km è la misura giusta per incontrarsi senza attraversare mezza città.',
  },
  {
    slug: 'torino', name: 'Torino', region: 'Piemonte', km: 5,
    zones: ['San Salvario', 'Vanchiglia', 'Quadrilatero Romano', 'Murazzi', 'Crocetta'],
    unis: ['Università di Torino', 'Politecnico'],
    intro: 'Torino ha una vita serale tranquilla e diffusa: San Salvario e Vanchiglia sono pieni di studenti e di persone appena arrivate in città.',
    tip: 'Il centro è compatto e piano: 2 km bastano per raggiungersi a piedi; 5 km se vuoi includere Crocetta e il Politecnico.',
  },
  {
    slug: 'bologna', name: 'Bologna', region: 'Emilia-Romagna', km: 2,
    zones: ['Via Zamboni', 'Piazza Santo Stefano', 'Pratello', 'Bolognina', 'Piazza Verdi'],
    unis: ['Alma Mater Studiorum'],
    intro: 'Bologna è una città universitaria: ogni anno arrivano migliaia di persone nuove che non conoscono nessuno. È il posto ideale per incontrarsi sotto i portici.',
    tip: 'Il centro sta tutto in pochi chilometri: con 1-2 km resti tra chi è nella tua stessa zona, tra via Zamboni e il Pratello.',
  },
  {
    slug: 'firenze', name: 'Firenze', region: 'Toscana', km: 2,
    zones: ['Santo Spirito', 'Sant’Ambrogio', 'Oltrarno', 'Campo di Marte', 'San Frediano'],
    unis: ['Università di Firenze'],
    intro: 'Tra turisti, studenti stranieri e fiorentini, Firenze è piena di persone diverse a pochi metri l’una dall’altra. Piazza Santo Spirito la sera ne è la prova.',
    tip: 'Il centro storico è piccolo: 1-2 km bastano. Utile anche se sei qui per qualche giorno e cerchi compagnia per un aperitivo in Oltrarno.',
  },
  {
    slug: 'genova', name: 'Genova', region: 'Liguria', km: 5,
    zones: ['Centro storico', 'Porto Antico', 'Boccadasse', 'Castelletto', 'Foce'],
    unis: ['Università di Genova'],
    intro: 'Genova si sviluppa lungo il mare e tra i caruggi: incontrarsi è più facile se sai chi è nei paraggi, dal Porto Antico a Boccadasse.',
    tip: 'La città è lunga e stretta: scegli 2 km nel centro storico, 5 km per arrivare fino a Foce e Boccadasse.',
  },
  {
    slug: 'palermo', name: 'Palermo', region: 'Sicilia', km: 5,
    zones: ['Kalsa', 'Vucciria', 'Politeama', 'Mondello', 'Ballarò'],
    unis: ['Università di Palermo'],
    intro: 'Palermo vive di sera, tra la Vucciria, la Kalsa e il Politeama. Per chi è appena arrivato o è qui in vacanza, trovare compagnia è questione di minuti.',
    tip: 'In centro bastano 2 km; d’estate scegli 10 km per includere Mondello e il mare.',
  },
  {
    slug: 'bari', name: 'Bari', region: 'Puglia', km: 2,
    zones: ['Bari Vecchia', 'Murat', 'Lungomare', 'Madonnella', 'Poggiofranco'],
    unis: ['Università di Bari', 'Politecnico di Bari'],
    intro: 'Bari Vecchia e il lungomare sono il cuore della città la sera. Con DuePassiQui vedi chi è disponibile adesso, a pochi passi da te.',
    tip: 'Tra Murat e Bari Vecchia ci si muove a piedi: 2 km è la scelta naturale.',
  },
  {
    slug: 'venezia', name: 'Venezia', region: 'Veneto', km: 2,
    zones: ['Campo Santa Margherita', 'Cannaregio', 'Rialto', 'Dorsoduro', 'Mestre'],
    unis: ['Ca’ Foscari', 'IUAV'],
    intro: 'A Venezia ci si perde tra calli e campi. Campo Santa Margherita e le fondamenta di Cannaregio sono i posti dove studenti e viaggiatori si incontrano.',
    tip: 'In centro storico 1-2 km coprono quasi tutta la città; a Mestre scegli 2-5 km.',
  },
  {
    slug: 'padova', name: 'Padova', region: 'Veneto', km: 2,
    zones: ['Piazza delle Erbe', 'Piazza dei Signori', 'Portello', 'Prato della Valle', 'Ghetto'],
    unis: ['Università di Padova'],
    intro: 'Padova è una delle città universitarie più grandi d’Italia: lo spritz in Piazza delle Erbe è il rito per conoscere gente nuova.',
    tip: 'Il centro è raccolto: 1-2 km bastano per restare tra le piazze e il Portello.',
  },
  {
    slug: 'verona', name: 'Verona', region: 'Veneto', km: 2,
    zones: ['Piazza Erbe', 'Veronetta', 'Ponte Pietra', 'Piazza Bra', 'San Zeno'],
    unis: ['Università di Verona'],
    intro: 'Tra turisti dell’Arena e studenti di Veronetta, Verona è piena di persone che passano di qui per poco e hanno voglia di conoscere qualcuno.',
    tip: 'Il centro è a misura di passeggiata: 2 km tra Piazza Bra, Piazza Erbe e Veronetta.',
  },
  {
    slug: 'catania', name: 'Catania', region: 'Sicilia', km: 5,
    zones: ['Via Etnea', 'Piazza Teatro Massimo', 'Piazza Università', 'Ognina', 'San Berillo'],
    unis: ['Università di Catania'],
    intro: 'La movida di Catania ruota intorno a via Etnea e alle piazze del centro. Un ottimo posto per incontrare persone nuove, studenti e viaggiatori.',
    tip: '2 km in centro; 5 km se vuoi arrivare fino a Ognina e al mare.',
  },
  {
    slug: 'pisa', name: 'Pisa', region: 'Toscana', km: 2,
    zones: ['Borgo Stretto', 'Piazza delle Vettovaglie', 'Lungarni', 'Piazza dei Cavalieri', 'San Martino'],
    unis: ['Università di Pisa', 'Scuola Normale', 'Sant’Anna'],
    intro: 'Pisa è piccola e piena di studenti: tra Borgo Stretto e Piazza delle Vettovaglie, la sera, è facile trovare qualcuno con cui parlare.',
    tip: 'La città si gira in bici: 1-2 km bastano per avere vicino tutto il centro.',
  },
  {
    slug: 'trieste', name: 'Trieste', region: 'Friuli-Venezia Giulia', km: 5,
    zones: ['Piazza Unità', 'Cavana', 'Barcola', 'Borgo Teresiano', 'San Giacomo'],
    unis: ['Università di Trieste', 'SISSA'],
    intro: 'Trieste è una città di confine, con studenti e ricercatori da tutto il mondo. D’estate tutti si ritrovano lungo il mare di Barcola.',
    tip: '2 km in centro; 5 km per arrivare fino a Barcola.',
  },
]

const style = readFileSync('public/come-funziona.html', 'utf8').match(/<style>[\s\S]*?<\/style>/)[0]
// Foto delle città (scripts/city-photos.mjs): una per città, con autore e licenza.
let PHOTOS = {}
try {
  PHOTOS = JSON.parse(readFileSync('public/citta/img/credits.json', 'utf8'))
} catch {
  /* nessuna foto: le pagine restano senza */
}
const photoHtml = (c) => {
  const p = PHOTOS[c.slug]
  if (!p) return ''
  const lic = p.licenseUrl ? `<a href="${esc(p.licenseUrl)}" rel="noopener license">${esc(p.license)}</a>` : esc(p.license)
  return `<figure class="hero"><img src="./img/${c.slug}.jpg" width="${p.width}" height="${p.height}" alt="${esc(p.alt)}, ${c.name}" decoding="async" fetchpriority="high" /><figcaption>${esc(p.alt)} · foto <a href="${esc(p.page)}" rel="noopener">${esc(p.author)}</a>, ${lic}, Wikimedia Commons</figcaption></figure>`
}
const list = (xs) => (xs.length > 1 ? `${xs.slice(0, -1).join(', ')} e ${xs.at(-1)}` : xs[0])
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;')

function cityPage(c, others) {
  const title = `Conoscere persone a ${c.name}, adesso — chat anonima | DuePassiQui`
  const desc = `Chi è disponibile vicino a te a ${c.name}, da ${list(c.zones.slice(0, 3))}: chat anonima senza registrazione, posizione mai precisa, chat cifrate. Gratis nel browser.`
  const url = `${SITE}/citta/${c.slug}.html`
  const ld = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'WebPage', '@id': url, url, name: `Conoscere persone a ${c.name}`, inLanguage: 'it', description: desc,
        about: { '@type': 'City', name: c.name, containedInPlace: { '@type': 'AdministrativeArea', name: c.region } },
        isPartOf: { '@id': `${SITE}/#website` }, primaryImageOfPage: PHOTOS[c.slug] ? `${SITE}/citta/img/${c.slug}.jpg` : `${SITE}/og-image.jpg`,
      },
      {
        '@type': 'BreadcrumbList', itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'DuePassiQui', item: `${SITE}/` },
          { '@type': 'ListItem', position: 2, name: 'Città', item: `${SITE}/citta/` },
          { '@type': 'ListItem', position: 3, name: c.name, item: url },
        ],
      },
    ],
  }
  return `<!doctype html>
<html lang="it">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${esc(title)}</title>
    <meta name="description" content="${esc(desc)}" />
    <meta name="robots" content="index, follow, max-image-preview:large" />
    <link rel="canonical" href="${url}" />
    <link rel="icon" type="image/svg+xml" href="../icon.svg" />
    <meta name="theme-color" content="#e2553d" />
    <meta property="og:type" content="website" />
    <meta property="og:site_name" content="DuePassiQui" />
    <meta property="og:locale" content="it_IT" />
    <meta property="og:url" content="${url}" />
    <meta property="og:title" content="${esc(`Conoscere persone a ${c.name} — DuePassiQui`)}" />
    <meta property="og:description" content="${esc(desc)}" />
    <meta property="og:image" content="${PHOTOS[c.slug] ? `${SITE}/citta/img/${c.slug}.jpg` : `${SITE}/og-image.jpg`}" />
    <meta name="twitter:card" content="summary_large_image" />
    <script type="application/ld+json">${JSON.stringify(ld)}</script>
    ${style}
    <style>.hero { margin: 4px 0 8px; } .hero img { display: block; width: 100%; height: auto; border-radius: 20px; background: var(--card); } .hero figcaption { margin-top: 6px; font-size: 12px; color: var(--muted); } .hero figcaption a { color: inherit; } .zones { display: flex; flex-wrap: wrap; gap: 6px; padding: 0; list-style: none; } .zones li { padding: 5px 12px; border-radius: 999px; background: var(--card); font-size: 15px; } .others { columns: 2; padding-left: 18px; }</style>
  </head>
  <body>
    <header>
      <a href="../"><img src="../icon.svg" alt="" width="32" height="32" />DuePassiQui</a>
      <a class="lang" href="./">Altre città</a>
    </header>
    <main>
      <h1>Conoscere persone a ${c.name}, adesso</h1>
      <p class="lead">${c.intro}</p>
      ${photoHtml(c)}
      <a class="cta" href="../">Apri DuePassiQui a ${c.name}</a>

      <h2>Dove usarla a ${c.name}</h2>
      <ul class="zones">${c.zones.map((z) => `<li>${z}</li>`).join('')}</ul>
      <p>${c.tip} La distanza la scegli tu, da 1 a 20 km, e vale in modo reciproco: due persone si vedono solo entro la distanza minore tra le due scelte.</p>
      <p>Studi a ${c.name}? Tra chi frequenta ${list(c.unis)} e chi è in Erasmus, ogni anno arrivano persone nuove che cercano qualcuno con cui uscire, studiare o fare due chiacchiere. Scegli "Disponibile per" (caffè, aperitivo, passeggiata, sport…) e fatti trovare.</p>

      <h2>Come funziona</h2>
      <div class="card">
        <h3>1. Ti presenti</h3>
        <p>Un nickname, due righe su di te e qualche interesse. Niente registrazione, email o numero di telefono.</p>
        <h3>2. Vedi chi è vicino</h3>
        <p>Le persone disponibili adesso a ${c.name}, entro la distanza che scegli. Nessuno vede dove sei: esce solo la zona, una cella di circa un chilometro.</p>
        <h3>3. Scrivi, e se vi va incontratevi</h3>
        <p>Chat cifrate da capo a capo, foto e messaggi a tempo, chiamate dirette. Per il primo incontro usa un luogo pubblico e l’<strong>Appuntamento sicuro</strong>: un contatto fidato segue la tua posizione e riceve un allarme se non confermi.</p>
      </div>

      <h2>Qualcosa in più</h2>
      <ul>
        <li><strong>Tracce:</strong> lascia un messaggio o una foto in un punto preciso di ${c.name}; lo trova solo chi passa di lì.</li>
        <li><strong>Sorprendimi:</strong> 5 minuti di chat con qualcuno a caso qui vicino; poi decidete insieme se continuare.</li>
        <li><strong>Faro:</strong> in mezzo alla folla i vostri schermi mostrano gli stessi colori, così vi riconoscete subito.</li>
        <li><strong>Bacheca di zona:</strong> "qualcuno per una partita stasera?", visibile solo a chi è nei paraggi.</li>
      </ul>

      <h2>Domande frequenti su ${c.name}</h2>
      <h3>Quante persone ci sono a ${c.name}?</h3>
      <p>Vedi solo chi ha l’app aperta in questo momento: di sera e nel fine settimana, nelle zone come ${list(c.zones.slice(0, 2))}, è più facile trovare qualcuno. Se non c’è nessuno, lascia una traccia o scrivi in bacheca: resta visibile per ore.</p>
      <h3>È sicura?</h3>
      <p>La tua posizione non viene mai mostrata, le chat sono cifrate e puoi bloccare e segnalare chiunque. È riservata ai maggiorenni: leggi le <a href="../regole.html">regole d’uso</a>.</p>
      <h3>Serve scaricare qualcosa?</h3>
      <p>No: funziona nel browser del telefono. Se vuoi, la aggiungi alla schermata Home come un’app.</p>

      <a class="cta" href="../">Inizia ora, è gratis</a>

      ${UNIS.some((u) => u.city === c.slug) ? `<h2>Università a ${c.name}</h2>
      <ul>${UNIS.filter((u) => u.city === c.slug).map((u) => `<li><a href="../universita/${u.slug}.html">Studenti ${u.del}</a></li>`).join('')}</ul>` : ''}

      <h2>Altre città</h2>
      <ul class="others">${others.map((o) => `<li><a href="./${o.slug}.html">${o.name}</a></li>`).join('')}</ul>
    </main>
    <footer>DuePassiQui · chat anonima per conoscere persone a ${c.name} · <a href="../come-funziona.html">Come funziona</a> · <a href="../regole.html">Regole d’uso</a></footer>
  </body>
</html>
`
}

function indexPage() {
  const url = `${SITE}/citta/`
  const ld = {
    '@context': 'https://schema.org', '@type': 'CollectionPage', url, name: 'DuePassiQui nelle città italiane', inLanguage: 'it',
    hasPart: CITIES.map((c) => ({ '@type': 'WebPage', name: `Conoscere persone a ${c.name}`, url: `${SITE}/citta/${c.slug}.html` })),
  }
  return `<!doctype html>
<html lang="it">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Conoscere persone nella tua città — DuePassiQui</title>
    <meta name="description" content="DuePassiQui a Milano, Roma, Napoli, Torino, Bologna, Firenze e nelle altre città italiane: chat anonima per conoscere chi è vicino a te, adesso." />
    <meta name="robots" content="index, follow" />
    <link rel="canonical" href="${url}" />
    <link rel="icon" type="image/svg+xml" href="../icon.svg" />
    <meta name="theme-color" content="#e2553d" />
    <script type="application/ld+json">${JSON.stringify(ld)}</script>
    ${style}
    <style>.cities { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 10px; padding: 0; list-style: none; } .cities a { display: block; padding: 14px 16px; border-radius: 16px; background: var(--card); text-decoration: none; color: var(--text); font-weight: 600; } .cities small { display: block; color: var(--muted); font-weight: 400; }</style>
  </head>
  <body>
    <header><a href="../"><img src="../icon.svg" alt="" width="32" height="32" />DuePassiQui</a></header>
    <main>
      <h1>Conoscere persone nella tua città</h1>
      <p class="lead">DuePassiQui funziona ovunque: vedi chi è disponibile entro la distanza che scegli, senza registrazione e senza mostrare dove sei. Ecco qualche consiglio per le principali città italiane.</p>
      <ul class="cities">${CITIES.map((c) => `<li><a href="./${c.slug}.html">${c.name}<small>${c.region}</small></a></li>`).join('')}</ul>
      <p>La tua città non c’è? Nessun problema: l’app funziona ovunque ci sia qualcuno con l’app aperta vicino a te. Studi? Vedi anche le <a href="../universita/">pagine per università</a>.</p>
      <a class="cta" href="../">Apri DuePassiQui</a>
    </main>
    <footer>DuePassiQui · <a href="../come-funziona.html">Come funziona</a> · <a href="../regole.html">Regole d’uso</a></footer>
  </body>
</html>
`
}


// Università principali: sedi note, città (per il collegamento), raggio consigliato.
const UNIS = [
  { slug: 'sapienza', del: 'della Sapienza', alla: 'alla Sapienza', name: 'Sapienza Università di Roma', short: 'Sapienza', city: 'roma', places: ['Città universitaria (piazzale Aldo Moro)', 'San Lorenzo', 'Policlinico Umberto I'], note: 'Con oltre centomila iscritti è uno degli atenei più grandi d’Europa: tra la Città universitaria e San Lorenzo, a pochi passi c’è sempre qualcuno.' },
  { slug: 'bologna', del: 'dell’Università di Bologna', alla: 'all’Università di Bologna', name: 'Alma Mater Studiorum – Università di Bologna', short: 'UniBo', city: 'bologna', places: ['Via Zamboni', 'Piazza Verdi', 'Piazza Scaravilli'], note: 'L’università più antica del mondo occidentale, fondata nel 1088: la zona universitaria è il cuore della vita serale di Bologna.' },
  { slug: 'federico-ii', del: 'della Federico II', alla: 'alla Federico II', name: 'Università di Napoli Federico II', short: 'Federico II', city: 'napoli', places: ['Corso Umberto I (sede centrale)', 'Monte Sant’Angelo', 'Centro storico'], note: 'Fondata nel 1224, è la più antica università pubblica e laica del mondo: tra la sede centrale e Monte Sant’Angelo passano decine di migliaia di studenti.' },
  { slug: 'padova', del: 'dell’Università di Padova', alla: 'all’Università di Padova', name: 'Università di Padova', short: 'UniPd', city: 'padova', places: ['Palazzo del Bo', 'Portello', 'Piazza delle Erbe'], note: 'Dal 1222, Padova vive con i suoi studenti: lo spritz in piazza dopo lezione è il modo più semplice per conoscere gente.' },
  { slug: 'statale-milano', del: 'della Statale di Milano', alla: 'alla Statale di Milano', name: 'Università degli Studi di Milano', short: 'Statale', city: 'milano', places: ['Via Festa del Perdono (Ca’ Granda)', 'Città Studi', 'Porta Romana'], note: 'La Statale è divisa tra il centro e Città Studi: due zone piene di studenti e di fuori sede che cercano compagnia.' },
  { slug: 'politecnico-milano', del: 'del Politecnico di Milano', alla: 'al Politecnico di Milano', name: 'Politecnico di Milano', short: 'PoliMi', city: 'milano', places: ['Campus Leonardo (piazza Leonardo da Vinci)', 'Campus Bovisa', 'Città Studi'], note: 'Ingegneria, architettura e design, con tanti studenti internazionali tra Leonardo e Bovisa.' },
  { slug: 'bocconi', del: 'della Bocconi', alla: 'alla Bocconi', name: 'Università Bocconi', short: 'Bocconi', city: 'milano', places: ['Via Sarfatti', 'Porta Romana', 'Navigli'], note: 'Campus a due passi dai Navigli, con studenti da tutto il mondo: la sera è facile trovare qualcuno per un aperitivo.' },
  { slug: 'cattolica-milano', del: 'della Cattolica', alla: 'alla Cattolica', name: 'Università Cattolica del Sacro Cuore (Milano)', short: 'Cattolica', city: 'milano', places: ['Largo Gemelli', 'Sant’Ambrogio', 'Corso Magenta'], note: 'In pieno centro, accanto a Sant’Ambrogio: pausa caffè e studio insieme sono a pochi passi.' },
  { slug: 'bicocca', del: 'della Bicocca', alla: 'alla Bicocca', name: 'Università di Milano-Bicocca', short: 'Bicocca', city: 'milano', places: ['Piazza dell’Ateneo Nuovo', 'Quartiere Bicocca', 'Viale Sarca'], note: 'Un campus moderno in un quartiere costruito intorno all’università: con 1 km resti tra chi studia lì.' },
  { slug: 'torino', del: 'dell’Università di Torino', alla: 'all’Università di Torino', name: 'Università di Torino', short: 'UniTo', city: 'torino', places: ['Palazzo Nuovo', 'Campus Luigi Einaudi', 'Vanchiglia'], note: 'Tra il Campus Einaudi e Vanchiglia c’è una delle zone più giovani di Torino.' },
  { slug: 'politecnico-torino', del: 'del Politecnico di Torino', alla: 'al Politecnico di Torino', name: 'Politecnico di Torino', short: 'PoliTo', city: 'torino', places: ['Corso Duca degli Abruzzi', 'Castello del Valentino', 'Crocetta'], note: 'Ingegneria in Crocetta e architettura al Valentino, con molti studenti arrivati da fuori.' },
  { slug: 'firenze', del: 'dell’Università di Firenze', alla: 'all’Università di Firenze', name: 'Università di Firenze', short: 'UniFi', city: 'firenze', places: ['Piazza San Marco', 'Campus di Novoli', 'Careggi'], note: 'Sedi sparse tra il centro storico, Novoli e Careggi: scegli la distanza in base al campus in cui sei.' },
  { slug: 'pisa', del: 'dell’Università di Pisa', alla: 'all’Università di Pisa', name: 'Università di Pisa', short: 'UniPi', city: 'pisa', places: ['Palazzo della Sapienza', 'Piazza dei Cavalieri', 'Borgo Stretto'], note: 'A Pisa l’università è la città: tra Sapienza, Normale e Sant’Anna, il centro è pieno di studenti.' },
  { slug: 'roma-tre', del: 'di Roma Tre', alla: 'a Roma Tre', name: 'Università Roma Tre', short: 'Roma Tre', city: 'roma', places: ['Via Ostiense', 'Garbatella', 'Marconi'], note: 'Tra Ostiense e Garbatella, quartieri vivaci per uscire dopo lezione.' },
  { slug: 'tor-vergata', del: 'di Tor Vergata', alla: 'a Tor Vergata', name: 'Università di Roma Tor Vergata', short: 'Tor Vergata', city: 'roma', places: ['Campus di Tor Vergata', 'Policlinico Tor Vergata'], note: 'Un campus grande e verde nella zona sud-est di Roma: utile per trovare chi è lì per una pausa o per studiare insieme.' },
  { slug: 'ca-foscari', del: 'di Ca’ Foscari', alla: 'a Ca’ Foscari', name: 'Università Ca’ Foscari Venezia', short: 'Ca’ Foscari', city: 'venezia', places: ['Ca’ Foscari (Dorsoduro)', 'Campus San Giobbe', 'Campo Santa Margherita'], note: 'Campo Santa Margherita, a due passi da Ca’ Foscari, è il punto d’incontro degli studenti la sera.' },
  { slug: 'genova', del: 'dell’Università di Genova', alla: 'all’Università di Genova', name: 'Università di Genova', short: 'UniGe', city: 'genova', places: ['Via Balbi', 'Centro storico', 'Albaro'], note: 'Le sedi storiche di via Balbi sono a pochi passi dai caruggi e dal Porto Antico.' },
  { slug: 'palermo', del: 'dell’Università di Palermo', alla: 'all’Università di Palermo', name: 'Università di Palermo', short: 'UniPa', city: 'palermo', places: ['Viale delle Scienze (Parco d’Orléans)', 'Steri', 'Centro storico'], note: 'Tra il campus di viale delle Scienze e il centro storico, Palermo offre tante occasioni per conoscersi.' },
  { slug: 'bari', del: 'dell’Università di Bari', alla: 'all’Università di Bari', name: 'Università di Bari Aldo Moro', short: 'UniBa', city: 'bari', places: ['Palazzo Ateneo (piazza Umberto I)', 'Campus Quagliariello', 'Murat'], note: 'Il Palazzo Ateneo è in pieno centro, tra Murat e il lungomare.' },
  { slug: 'catania', del: 'dell’Università di Catania', alla: 'all’Università di Catania', name: 'Università di Catania', short: 'UniCt', city: 'catania', places: ['Piazza Università', 'Cittadella universitaria', 'Via Etnea'], note: 'Da Piazza Università a via Etnea si passa dalla lezione all’aperitivo in pochi minuti.' },
]

function uniPage(u) {
  const c = CITIES.find((x) => x.slug === u.city)
  const url = `${SITE}/universita/${u.slug}.html`
  const title = `Conoscere studenti ${u.del}${u.del.includes(c.name) ? '' : ` a ${c.name}`} — DuePassiQui`
  const desc = `Studi ${u.alla}? Vedi chi è disponibile adesso vicino a ${list(u.places.slice(0, 2))}: per studiare insieme, un caffè o uscire. Senza registrazione, chat cifrate.`
  const siblings = UNIS.filter((x) => x.city === u.city && x !== u)
  const ld = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'WebPage', '@id': url, url, name: `Conoscere studenti ${u.del}`, inLanguage: 'it', description: desc,
        about: { '@type': 'CollegeOrUniversity', name: u.name, address: { '@type': 'PostalAddress', addressLocality: c.name, addressCountry: 'IT' } },
        isPartOf: { '@id': `${SITE}/#website` },
      },
      {
        '@type': 'BreadcrumbList', itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'DuePassiQui', item: `${SITE}/` },
          { '@type': 'ListItem', position: 2, name: 'Università', item: `${SITE}/universita/` },
          { '@type': 'ListItem', position: 3, name: u.short, item: url },
        ],
      },
    ],
  }
  return `<!doctype html>
<html lang="it">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${esc(title)}</title>
    <meta name="description" content="${esc(desc)}" />
    <meta name="robots" content="index, follow" />
    <link rel="canonical" href="${url}" />
    <link rel="icon" type="image/svg+xml" href="../icon.svg" />
    <meta name="theme-color" content="#e2553d" />
    <meta property="og:type" content="website" />
    <meta property="og:site_name" content="DuePassiQui" />
    <meta property="og:locale" content="it_IT" />
    <meta property="og:url" content="${url}" />
    <meta property="og:title" content="${esc(`Studenti ${u.del} vicino a te — DuePassiQui`)}" />
    <meta property="og:description" content="${esc(desc)}" />
    <meta property="og:image" content="${PHOTOS[c.slug] ? `${SITE}/citta/img/${c.slug}.jpg` : `${SITE}/og-image.jpg`}" />
    <meta name="twitter:card" content="summary_large_image" />
    <script type="application/ld+json">${JSON.stringify(ld)}</script>
    ${style}
    <style>.zones { display: flex; flex-wrap: wrap; gap: 6px; padding: 0; list-style: none; } .zones li { padding: 5px 12px; border-radius: 999px; background: var(--card); font-size: 15px; } .disclaimer { font-size: 13px; color: var(--muted); }</style>
  </head>
  <body>
    <header>
      <a href="../"><img src="../icon.svg" alt="" width="32" height="32" />DuePassiQui</a>
      <a class="lang" href="./">Altre università</a>
    </header>
    <main>
      <h1>Conoscere studenti ${u.del}</h1>
      <p class="lead">${u.note}</p>
      <a class="cta" href="../">Apri DuePassiQui</a>

      <h2>Dove funziona meglio</h2>
      <ul class="zones">${u.places.map((z) => `<li>${z}</li>`).join('')}</ul>
      <p>Imposta <strong>1 km</strong> per vedere solo chi è nel tuo stesso campus, <strong>2 km</strong> per includere i quartieri intorno. La visibilità è reciproca: due persone si vedono solo entro la distanza minore tra le due scelte.</p>

      <h2>Per chi studia ${u.alla}</h2>
      <ul>
        <li><strong>Fuori sede ed Erasmus:</strong> appena arrivati a ${c.name} non conosci nessuno? Scegli "Disponibile per" (caffè, mangiare, due chiacchiere…) e chi è vicino ti trova.</li>
        <li><strong>Studiare insieme:</strong> scrivi in <strong>bacheca</strong> "qualcuno in biblioteca per ripassare?": la vede solo chi è nei paraggi, e sparisce dopo qualche ora.</li>
        <li><strong>Gruppi aperti:</strong> crea un gruppo per il tuo corso o per una serata; chi è vicino entra senza invito.</li>
        <li><strong>Sorprendimi:</strong> 5 minuti di chat con qualcuno a caso nel campus, poi decidete insieme se continuare.</li>
      </ul>

      <h2>Anonima e sicura</h2>
      <p>Niente registrazione, email universitaria o numero di telefono: solo un nickname. Nessuno vede dove sei (esce solo la zona, circa 1 km), le chat sono cifrate da capo a capo e puoi bloccare e segnalare chiunque. È riservata ai maggiorenni: leggi le <a href="../regole.html">regole d’uso</a>.</p>

      <a class="cta" href="../">Inizia ora, è gratis</a>

      <h2>Vedi anche</h2>
      <ul>
        <li><a href="../citta/${c.slug}.html">DuePassiQui a ${c.name}</a></li>
        ${siblings.map((o) => `<li><a href="./${o.slug}.html">Studenti ${o.del}</a></li>`).join('\n        ')}
      </ul>
      <p class="disclaimer">DuePassiQui è un progetto indipendente: non è affiliato, sponsorizzato o approvato da ${u.name}. Il nome dell’ateneo è usato solo per indicare dove si trovano i suoi studenti.</p>
    </main>
    <footer>DuePassiQui · <a href="../come-funziona.html">Come funziona</a> · <a href="../regole.html">Regole d’uso</a> · <a href="./">Università</a></footer>
  </body>
</html>
`
}

function uniIndex() {
  const url = `${SITE}/universita/`
  const ld = { '@context': 'https://schema.org', '@type': 'CollectionPage', url, name: 'DuePassiQui nelle università italiane', inLanguage: 'it',
    hasPart: UNIS.map((u) => ({ '@type': 'WebPage', name: `Conoscere studenti ${u.del}`, url: `${SITE}/universita/${u.slug}.html` })) }
  return `<!doctype html>
<html lang="it">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Conoscere studenti nella tua università — DuePassiQui</title>
    <meta name="description" content="DuePassiQui alla Sapienza, a Bologna, alla Federico II, a Padova, al Politecnico e nelle altre università italiane: chi è disponibile nel tuo campus, adesso." />
    <meta name="robots" content="index, follow" />
    <link rel="canonical" href="${url}" />
    <link rel="icon" type="image/svg+xml" href="../icon.svg" />
    <meta name="theme-color" content="#e2553d" />
    <script type="application/ld+json">${JSON.stringify(ld)}</script>
    ${style}
    <style>.cities { display: grid; grid-template-columns: repeat(auto-fill, minmax(160px, 1fr)); gap: 10px; padding: 0; list-style: none; } .cities a { display: block; padding: 14px 16px; border-radius: 16px; background: var(--card); text-decoration: none; color: var(--text); font-weight: 600; } .cities small { display: block; color: var(--muted); font-weight: 400; } .disclaimer { font-size: 13px; color: var(--muted); }</style>
  </head>
  <body>
    <header><a href="../"><img src="../icon.svg" alt="" width="32" height="32" />DuePassiQui</a><a class="lang" href="../citta/">Città</a></header>
    <main>
      <h1>Conoscere studenti nella tua università</h1>
      <p class="lead">Fuori sede, Erasmus o semplicemente in cerca di qualcuno con cui studiare o prendere un caffè: DuePassiQui ti mostra chi è disponibile nel tuo campus, adesso, senza registrazione.</p>
      <ul class="cities">${UNIS.map((u) => `<li><a href="./${u.slug}.html">${u.short}<small>${CITIES.find((c) => c.slug === u.city).name}</small></a></li>`).join('')}</ul>
      <a class="cta" href="../">Apri DuePassiQui</a>
      <p class="disclaimer">DuePassiQui è un progetto indipendente, non affiliato alle università citate.</p>
    </main>
    <footer>DuePassiQui · <a href="../come-funziona.html">Come funziona</a> · <a href="../regole.html">Regole d’uso</a></footer>
  </body>
</html>
`
}

function sitemap() {
  const entry = (loc, prio, freq, alts = []) => `  <url>
    <loc>${SITE}/${loc}</loc>
    <lastmod>${TODAY}</lastmod>
    <changefreq>${freq}</changefreq>
    <priority>${prio}</priority>
${alts.map(([l, h]) => `    <xhtml:link rel="alternate" hreflang="${l}" href="${SITE}/${h}" />`).join('\n')}${alts.length ? '\n' : ''}  </url>`
  const base = [
    entry('', '1.0', 'weekly', [['it', ''], ['en', 'how-it-works.html']]),
    entry('come-funziona.html', '0.8', 'monthly', [['it', 'come-funziona.html'], ['en', 'how-it-works.html']]),
    entry('how-it-works.html', '0.8', 'monthly', [['en', 'how-it-works.html'], ['it', 'come-funziona.html']]),
    entry('regole.html', '0.5', 'monthly', [['it', 'regole.html'], ['en', 'rules.html']]),
    entry('rules.html', '0.5', 'monthly', [['en', 'rules.html'], ['it', 'regole.html']]),
    entry('codice-sorgente.html', '0.4', 'monthly', [['it', 'codice-sorgente.html'], ['en', 'source-code.html']]),
    entry('source-code.html', '0.4', 'monthly', [['en', 'source-code.html'], ['it', 'codice-sorgente.html']]),
    entry('citta/', '0.7', 'monthly'),
    ...CITIES.map((c) => entry(`citta/${c.slug}.html`, '0.7', 'monthly')),
    entry('universita/', '0.6', 'monthly'),
    ...UNIS.map((u) => entry(`universita/${u.slug}.html`, '0.6', 'monthly')),
  ]
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">
${base.join('\n')}
</urlset>
`
}

mkdirSync('public/citta', { recursive: true })
for (const c of CITIES) writeFileSync(`public/citta/${c.slug}.html`, cityPage(c, CITIES.filter((o) => o !== c)))
writeFileSync('public/citta/index.html', indexPage())
mkdirSync('public/universita', { recursive: true })
for (const u of UNIS) writeFileSync(`public/universita/${u.slug}.html`, uniPage(u))
writeFileSync('public/universita/index.html', uniIndex())
writeFileSync('public/sitemap.xml', sitemap())
console.log(`${CITIES.length} città, ${UNIS.length} università, indici e sitemap generati.`)
