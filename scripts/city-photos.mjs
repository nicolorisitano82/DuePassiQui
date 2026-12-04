// Scarica una foto per città da Wikimedia Commons (immagine principale della voce di Wikipedia),
// solo con licenze libere (pubblico dominio, CC0, CC BY, CC BY-SA), ridotta a 1280 px.
// Salva public/citta/img/<slug>.jpg e i crediti in public/citta/img/credits.json.
// Uso: node scripts/city-photos.mjs  (da rieseguire solo per cambiare le foto)
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'

// Il luogo più riconoscibile di ogni città (la voce della città ha spesso un collage verticale).
const CITIES = {
  milano: 'Duomo di Milano', roma: 'Colosseo', napoli: 'Castel dell\'Ovo', torino: 'Mole Antonelliana',
  bologna: 'Piazza Maggiore (Bologna)', firenze: 'Ponte Vecchio', genova: 'Lanterna di Genova', palermo: 'Cattedrale di Palermo',
  bari: 'Basilica di San Nicola', venezia: 'Canal Grande', padova: 'Prato della Valle', verona: 'Arena di Verona',
  catania: 'Piazza del Duomo (Catania)', pisa: 'Torre di Pisa', trieste: "Piazza Unità d'Italia",
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const UA = { 'User-Agent': 'city-photo-fetcher/1.0 (static site build script)' }
const FREE = /^(public domain|pd|cc0|cc by(-sa)? [0-9.]+|cc-by(-sa)?-[0-9.]+)/i
const strip = (html) => String(html ?? '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim()

mkdirSync('public/citta/img', { recursive: true })
let credits = {}
try {
  credits = JSON.parse(readFileSync('public/citta/img/credits.json', 'utf8'))
} catch {
  /* prima volta */
}
const getJson = async (url) => {
  for (let i = 0; i < 4; i++) {
    const r = await fetch(url, { headers: UA })
    const t = await r.text()
    if (r.ok && t.startsWith('{')) return JSON.parse(t)
    await wait(8000 * (i + 1)) // limitati: si aspetta e si riprova
  }
  throw new Error(`richiesta fallita: ${url.slice(0, 80)}`)
}

// 1. Un'unica richiesta: il file dell'immagine principale di ogni voce.
const todo = Object.entries(CITIES).filter(([slug]) => !credits[slug])
const titles = todo.map(([, t]) => t)
const pi = await getJson(`https://it.wikipedia.org/w/api.php?action=query&format=json&redirects=1&prop=pageimages&piprop=name&titles=${encodeURIComponent(titles.join('|'))}`)
const norm = Object.fromEntries([...(pi.query.normalized ?? []), ...(pi.query.redirects ?? [])].map((x) => [x.from, x.to]))
const fileOf = Object.fromEntries(Object.values(pi.query.pages).map((pg) => [pg.title, pg.pageimage]))
const files = Object.fromEntries(todo.map(([slug, t]) => [slug, fileOf[norm[norm[t] ?? t] ?? norm[t] ?? t]]))

// 2. Un'unica richiesta: licenza, autore e miniatura di tutti i file.
const names = Object.values(files).filter(Boolean)
const ii = await getJson(`https://commons.wikimedia.org/w/api.php?action=query&format=json&prop=imageinfo&iiprop=url|extmetadata|mime&iiurlwidth=1280&titles=${encodeURIComponent(names.map((n) => `File:${n}`).join('|'))}`)
const infoOf = {}
const cnorm = Object.fromEntries((ii.query.normalized ?? []).map((x) => [x.to, x.from]))
for (const pg of Object.values(ii.query.pages)) if (pg.imageinfo) infoOf[(cnorm[pg.title] ?? pg.title).replace(/^File:/, '')] = pg.imageinfo[0]

// 3. Scaricamenti uno alla volta.
for (const [slug, title] of todo) {
  try {
    const file = files[slug]
    const info = file && (infoOf[file] ?? infoOf[file.replace(/_/g, ' ')])
    if (!info) throw new Error(`nessuna immagine su Commons (${file ?? '—'})`)
    const m = info.extmetadata
    const license = strip(m.LicenseShortName?.value)
    if (!FREE.test(license)) throw new Error(`licenza non libera: ${license}`)
    if (!/jpe?g/i.test(info.mime)) throw new Error(`formato ${info.mime}`)
    const img = await fetch(info.thumburl, { headers: UA })
    if (!img.ok) throw new Error(`scaricamento ${img.status}`)
    const out = `public/citta/img/${slug}.jpg`
    writeFileSync(out, Buffer.from(await img.arrayBuffer()))
    // Leggera: lato lungo 960 px, JPEG qualità 68 (sips su macOS).
    execFileSync('sips', ['-Z', '960', '-s', 'format', 'jpeg', '-s', 'formatOptions', '68', out, '--out', out], { stdio: 'ignore' })
    const buf = readFileSync(out)
    const dims = execFileSync('sips', ['-g', 'pixelWidth', '-g', 'pixelHeight', out]).toString()
    const w = Number(/pixelWidth: (\d+)/.exec(dims)?.[1]), h = Number(/pixelHeight: (\d+)/.exec(dims)?.[1])
    credits[slug] = {
      author: strip(m.Artist?.value).slice(0, 120) || 'Autore sconosciuto',
      license,
      licenseUrl: m.LicenseUrl?.value ?? '',
      page: info.descriptionurl,
      width: w,
      height: h,
      alt: title,
    }
    console.log(`${slug}: ${license} · ${(buf.length / 1024).toFixed(0)} KB · ${credits[slug].author}`)
  } catch (e) {
    console.log(`${slug}: saltata (${e.message})`)
  }
  await wait(2500)
}
writeFileSync('public/citta/img/credits.json', JSON.stringify(credits, null, 2))
