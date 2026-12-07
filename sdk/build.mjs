// Impacchetta l'SDK in dist/index.js riusando il protocollo dell'app (src/lib).
import { build } from 'esbuild'

await build({
  entryPoints: [new URL('./src/index.ts', import.meta.url).pathname],
  outfile: new URL('./dist/index.js', import.meta.url).pathname,
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  // Le dipendenze restano dipendenze (installate con l'SDK), il codice dell'app viene incluso.
  packages: 'external',
  // Fuori da Vite: niente modalità sviluppo (nessun relay locale da localStorage).
  define: { 'import.meta.env.DEV': 'false' },
  logLevel: 'info',
})
