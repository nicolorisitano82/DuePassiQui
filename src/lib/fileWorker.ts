/// <reference lib="webworker" />
/**
 * Scrittura dei file ricevuti nello spazio privato del sito (OPFS), con l'accesso sincrono:
 * scrive al suo posto, senza copie temporanee, anche per file di decine di GB. Funziona su
 * Chrome, Firefox e Safari (anche iPhone), solo dentro un worker.
 */
type In =
  | { op: 'open'; name: string }
  | { op: 'write'; pos: number; data: ArrayBuffer }
  | { op: 'close' }
  | { op: 'abort' }

type Sync = { write(b: ArrayBuffer, o: { at: number }): number; flush(): void; close(): void; truncate(n: number): void }
type FH = { createSyncAccessHandle(): Promise<Sync> }
type Dir = { getFileHandle(n: string, o?: { create?: boolean }): Promise<FH>; removeEntry(n: string): Promise<void> }

let handle: Sync | null = null
let name = ''
let failed = false
let queue = Promise.resolve()

const post = (m: unknown) => (self as unknown as Worker).postMessage(m)

self.onmessage = (e: MessageEvent<In>) => {
  const m = e.data
  queue = queue.then(async () => {
    try {
      if (m.op === 'open') {
        name = m.name
        const dir = (await (navigator.storage as unknown as { getDirectory(): Promise<Dir> }).getDirectory()) as Dir
        const fh = await dir.getFileHandle(name, { create: true })
        handle = await fh.createSyncAccessHandle()
        handle.truncate(0)
        post({ op: 'open', ok: true })
      } else if (m.op === 'write') {
        if (!handle || failed) return
        let off = 0
        while (off < m.data.byteLength) off += handle.write(m.data.slice(off), { at: m.pos + off }) || m.data.byteLength
      } else if (m.op === 'close') {
        handle?.flush()
        handle?.close()
        handle = null
        post({ op: 'close', ok: !failed })
      } else if (m.op === 'abort') {
        handle?.close()
        handle = null
        const dir = (await (navigator.storage as unknown as { getDirectory(): Promise<Dir> }).getDirectory()) as Dir
        await dir.removeEntry(name).catch(() => {})
        post({ op: 'abort', ok: true })
      }
    } catch (err) {
      failed = true
      post({ op: m.op, ok: false, error: `${(err as Error)?.name ?? 'Error'}: ${(err as Error)?.message ?? err} @${m.op}${m.op === 'write' ? ' ' + m.pos : ''}` })
    }
  })
}
