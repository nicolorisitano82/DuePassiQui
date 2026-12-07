// Server Blossom minimo, SOLO per le prove in locale: tiene i file in memoria.
// Avvio: node scripts/dev-blossom.mjs [porta]   (predefinita 3300)
// App in sviluppo: localStorage['duepassiqui.devBlossom'] = 'http://localhost:3300'
// Bot: new Bot({ ..., blossom: ['http://localhost:3300'] })
import { createServer } from 'node:http'
import { createHash } from 'node:crypto'

const port = Number(process.argv[2] ?? 3300)
const base = `http://localhost:${port}`
const blobs = new Map()
const MAX = 60 * 1024 * 1024

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, HEAD, PUT, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type, X-SHA-256',
}

createServer((req, res) => {
  const send = (code, body, headers = {}) => {
    res.writeHead(code, { ...cors, ...headers })
    res.end(body)
  }
  if (req.method === 'OPTIONS') return send(204)
  if (req.method === 'PUT' && req.url === '/upload') {
    if (!req.headers.authorization?.startsWith('Nostr ')) return send(401, '', { 'X-Reason': 'auth richiesta' })
    const chunks = []
    let size = 0
    req.on('data', (c) => {
      size += c.length
      if (size > MAX) req.destroy()
      else chunks.push(c)
    })
    req.on('end', () => {
      const data = Buffer.concat(chunks)
      const sha256 = createHash('sha256').update(data).digest('hex')
      if (req.headers['x-sha-256'] && req.headers['x-sha-256'] !== sha256) return send(400, '', { 'X-Reason': 'hash diverso' })
      blobs.set(sha256, data)
      console.log(`upload ${sha256.slice(0, 12)}… ${data.length} byte`)
      const desc = { url: `${base}/${sha256}`, sha256, size: data.length, type: 'application/octet-stream', uploaded: Math.floor(Date.now() / 1000) }
      send(200, JSON.stringify(desc), { 'Content-Type': 'application/json' })
    })
    return
  }
  const sha = req.url?.slice(1, 65)
  if (req.method === 'GET' || req.method === 'HEAD') {
    const data = blobs.get(sha)
    if (!data) return send(404)
    return send(200, req.method === 'HEAD' ? undefined : data, { 'Content-Type': 'application/octet-stream', 'Content-Length': data.length })
  }
  if (req.method === 'DELETE') return send(blobs.delete(sha) ? 200 : 404)
  send(404)
}).listen(port, () => console.log(`Blossom di prova su ${base}`))
