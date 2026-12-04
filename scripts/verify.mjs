// Controlla che il sito online sia identico a una build: scarica ogni file elencato nelle
// impronte e ne confronta lo SHA-256.
// Uso: node scripts/verify.mjs [indirizzo del sito] [checksums.txt locale o URL]
//   es. node scripts/verify.mjs https://duepassiqui.altervista.org https://github.com/nicolorisitano82/DuePassiQui/releases/latest/download/checksums.txt
// File che il gestore del sito modifica o rinomina sul server e quindi non si confrontano:
//   config.json (configurazione), .htaccess (pubblicato come "htaccess" e rinominato).
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'

const site = (process.argv[2] ?? 'https://duepassiqui.altervista.org').replace(/\/+$/, '')
const src = process.argv[3] ?? 'release/checksums.txt'
const SKIP = new Set(['config.json', '.htaccess', 'htaccess'])

const text = /^https?:/.test(src) ? await (await fetch(src)).text() : readFileSync(src, 'utf8')
const entries = text
  .split('\n')
  .map((l) => /^([0-9a-f]{64}) {2}(.+)$/.exec(l))
  .filter(Boolean)
  .map((m) => ({ hash: m[1], path: m[2] }))

let ok = 0
const bad = []
const skipped = []
for (const e of entries) {
  if (SKIP.has(e.path)) {
    skipped.push(e.path)
    continue
  }
  const res = await fetch(`${site}/${e.path.split('/').map(encodeURIComponent).join('/')}`, { cache: 'no-store' })
  if (!res.ok) {
    bad.push(`${e.path}: HTTP ${res.status}`)
    continue
  }
  const got = createHash('sha256').update(Buffer.from(await res.arrayBuffer())).digest('hex')
  if (got === e.hash) ok++
  else bad.push(`${e.path}: impronta diversa`)
}

console.log(`${ok}/${entries.length - skipped.length} file identici${skipped.length ? ` (non confrontati: ${skipped.join(', ')})` : ''}`)
if (bad.length) {
  console.log('Differenze:')
  for (const b of bad) console.log(`  ${b}`)
  process.exit(1)
}
console.log('Il sito corrisponde alla build.')
