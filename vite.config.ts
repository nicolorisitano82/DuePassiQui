import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

export default defineConfig({
  // Percorsi relativi: il sito statico funziona anche da IPFS o da sottocartelle.
  base: './',
  // Consente l'accesso tramite tunnel Cloudflare temporaneo (test su telefono).
  preview: { allowedHosts: ['.trycloudflare.com'] },
  plugins: [
    react(),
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
