import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { registerSW } from 'virtual:pwa-register'
import './index.css'
import App from './App.tsx'
import { Guard } from './ui/Guard'
import { initSite } from './ui/site'
import { startVaultSync } from './lib/vault'
import { tr } from './i18n'
import { startNotifications } from './lib/notify'
import { GuardPage } from './ui/GuardPage'
import { parseGuardHash } from './lib/guard'

// App in secondo piano: foto e video condivisi vengono sfocati (anteprima del multitasking).
const markHidden = () => document.documentElement.classList.toggle('app-hidden', document.hidden)
document.addEventListener('visibilitychange', markHidden)

// Il service worker fissa la versione installata: un aggiornamento del codice
// non viene applicato in silenzio, ma solo se l'utente lo accetta.
const updateSW = registerSW({
  onNeedRefresh() {
    if (confirm(tr().app.updateReady)) void updateSW(true)
  },
})

// Link del contatto fidato (./#guard=…): pagina a sé, senza attivazione, posizione o pubblicità.
const guard = parseGuardHash(location.hash)

if (!guard) {
  // Configurazione del sito (config.json): banner e consenso cookie.
  initSite()
  startVaultSync()
  // Notifiche locali (se attivate nel Profilo): solo con l'app in background.
  startNotifications()
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Guard>{guard ? <GuardPage sk={guard.sk} nick={guard.nick} /> : <App />}</Guard>
  </StrictMode>,
)
