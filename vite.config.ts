import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

/**
 * Content-Security-Policy, solo nella build: limita da dove possono arrivare script e risorse.
 * Script solo dal sito e da Iubenda (consenso cookie); niente script scritti nella pagina, niente
 * plugin. Le connessioni restano aperte a https/wss perché relay e server dei file li sceglie
 * l'utente o la rete. Il banner pubblicitario è in ad.html, una pagina a parte isolata (sandbox).
 * È un meta tag perché Altervista ignora le intestazioni del .htaccess (frame-ancestors non vale
 * nei meta: contro i riquadri c'è public/boot.js).
 */
const CSP = [
  "default-src 'self'",
  "script-src 'self' https://*.iubenda.com",
  "style-src 'self' 'unsafe-inline' https://*.iubenda.com",
  "img-src 'self' data: blob: https:",
  "media-src 'self' blob:",
  "font-src 'self' data: https://*.iubenda.com",
  "connect-src 'self' https: wss:",
  "frame-src 'self' https://*.iubenda.com",
  "worker-src 'self' blob:",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  'upgrade-insecure-requests',
].join('; ')

const cspPlugin = (): Plugin => ({
  name: 'duepassiqui-csp',
  apply: 'build',
  transformIndexHtml: (html) =>
    html.replace('<meta charset="UTF-8" />', `<meta charset="UTF-8" />\n    <meta http-equiv="Content-Security-Policy" content="${CSP}" />`),
})

export default defineConfig({
  // Percorsi relativi: il sito statico funziona anche da IPFS o da sottocartelle.
  base: './',
  // Consente l'accesso tramite tunnel Cloudflare temporaneo (test su telefono).
  preview: { allowedHosts: ['.trycloudflare.com'] },
  plugins: [
    react(),
    cspPlugin(),
    VitePWA({
      registerType: 'prompt',
      includeAssets: ['icon.svg'],
      // Tocco sulle notifiche locali: apre la chat giusta (public/notify-sw.js).
      workbox: {
        importScripts: ['notify-sw.js'],
        // L'app risponde solo alle pagine: file come sitemap.xml, robots.txt o config.json aperti
        // nel browser vanno sempre al server (altrimenti si vedrebbe l'app al loro posto).
        navigateFallbackDenylist: [/\.(xml|txt|json|webmanifest|js|css|png|jpe?g|svg|ico|zip)$/i],
      },
      manifest: {
        name: 'DuePassiQui',
        short_name: 'DuePassiQui',
        description: 'Chat anonima per conoscere persone vicine: senza registrazione, chat e chiamate cifrate.',
        categories: ['social', 'lifestyle'],
        lang: 'it',
        start_url: './',
        scope: './',
        display: 'standalone',
        background_color: '#f5f5f7',
        theme_color: '#e2553d',
        icons: [
          { src: 'icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' },
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
    }),
  ],
})
