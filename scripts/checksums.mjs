// Impronte SHA-256 di ogni file del sito compilato (dist/), in ordine, più un'impronta complessiva.
// Scrive release/checksums.txt. Due build dello stesso commit danno lo stesso file: chiunque può
// ricompilare e confrontare, o controllare il sito online con scripts/verify.mjs.
// Uso: node scripts/checksums.mjs [cartella] [file di uscita]
import { createHash } from 'node:crypto'
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'

const root = process.argv[2] ?? 'dist'
const out = process.argv[3] ?? 'release/checksums.txt'

const walk = (dir) =>
  readdirSync(dir).flatMap((name) => {
    const p = join(dir, name)
    return statSync(p).isDirectory() ? walk(p) : [p]
  })

const files = walk(root)
  .map((p) => relative(root, p).split('\\').join('/'))
  .filter((p) => !p.endsWith('.DS_Store'))
  .sort()

const lines = files.map((p) => `${createHash('sha256').update(readFileSync(join(root, p))).digest('hex')}  ${p}`)
const total = createHash('sha256').update(lines.join('\n')).digest('hex')
mkdirSync(dirname(out), { recursive: true })
writeFileSync(out, `${lines.join('\n')}\n# totale ${total}\n`)
console.log(`${files.length} file · impronta complessiva ${total}`)
