import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { registerSW } from 'virtual:pwa-register'
import './index.css'
import App from './App.tsx'
import { initSite } from './ui/site'

// Il service worker fissa la versione installata: un aggiornamento del codice
// non viene applicato in silenzio, ma solo se l'utente lo accetta.
const updateSW = registerSW({
  onNeedRefresh() {
    if (confirm('È disponibile una nuova versione di DuePassiQui. Aggiornare ora?')) void updateSW(true)
  },
})

// Configurazione del sito (config.json): banner e consenso cookie.
initSite()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
