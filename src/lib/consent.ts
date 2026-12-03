import type { SiteConfig } from './siteConfig'

/**
 * Consenso cookie con Iubenda (widget "embed": un solo script con la configurazione fatta sul
 * pannello Iubenda: testi, lingua, TCF, aspetto del banner).
 *
 * Iubenda deve girare nella pagina principale: mostra il banner del consenso sopra l'app ed
 * eventualmente fornisce l'API TCF (__tcfapi) che gli annunci, nel loro iframe isolato,
 * interrogano via postMessage. È l'unico script di terze parti eseguito nella pagina dell'app.
 *
 * Regola per gli annunci:
 *  - nessun annuncio finché l'utente non ha scelto;
 *  - con TCF attivo, la scelta arriva agli annunci tramite TCF (personalizzati o no);
 *  - senza TCF, gli annunci non saprebbero della scelta: si caricano solo con il consenso
 *    alla finalità "Marketing" (5) e si tolgono se viene revocato.
 */

type TcData = { eventStatus?: string; gdprApplies?: boolean }
type TcfApi = (cmd: string, version: number, cb: (data: TcData, ok: boolean) => void, param?: unknown) => void
type IubCs = {
  api?: { isPreferenceExpressed?: () => boolean; openPreferences?: () => void }
  consent?: { purposes?: Record<string, boolean>; id?: number }
}

declare global {
  interface Window {
    __tcfapi?: TcfApi
    _iub?: { cs?: IubCs } & unknown[]
  }
}

/** Finalità Iubenda "Marketing" (annunci personalizzati). */
const MARKETING = '5'

export type ConsentState = {
  decided: boolean // l'utente ha scelto (o la scelta non serve)
  ads: boolean // si possono caricare gli annunci
}

let state: ConsentState = { decided: false, ads: false }
const listeners = new Set<(s: ConsentState) => void>()
const update = (s: ConsentState) => {
  if (s.decided === state.decided && s.ads === state.ads) return
  state = s
  listeners.forEach((f) => f(state))
}

export const getConsent = () => state
export function onConsent(f: (s: ConsentState) => void) {
  listeners.add(f)
  return () => listeners.delete(f)
}

export const iubendaWidgetUrl = (id: string) => `https://embeds.iubenda.com/widgets/${id}.js`

let started = false

export function startConsent(cfg: SiteConfig['iubenda']) {
  if (started) return
  started = true
  if (!cfg.enabled) {
    // Nessun gestore del consenso configurato: gli annunci partono (responsabilità del gestore del sito).
    update({ decided: true, ads: true })
    return
  }

  // Iubenda salva la scelta in un cookie sul dominio di secondo livello (.altervista.org).
  // altervista.org è nella Public Suffix List: il browser rifiuta quel cookie e il banner
  // ricompare a ogni caricamento. Il cookie va quindi sul dominio esatto del sito.
  // Il widget conserva una csConfiguration già presente e la fonde con quella del pannello.
  const iub = (window._iub = window._iub || ([] as unknown as NonNullable<Window['_iub']>)) as { csConfiguration?: Record<string, unknown> }
  iub.csConfiguration = { ...iub.csConfiguration, localConsentDomainExact: true }

  const s = document.createElement('script')
  s.src = iubendaWidgetUrl(cfg.widgetId)
  s.async = true
  s.referrerPolicy = 'origin'
  document.head.appendChild(s)

  // TCF: se presente, è lui a comunicare la scelta agli annunci.
  let tcf = false
  let tcfDecided = false
  const hookTcf = () => {
    if (tcf || typeof window.__tcfapi !== 'function') return
    tcf = true
    window.__tcfapi('addEventListener', 2, (data, ok) => {
      if (!ok) return
      if (data.gdprApplies === false || data.eventStatus === 'tcloaded' || data.eventStatus === 'useractioncomplete') {
        tcfDecided = true
        check()
      }
    })
  }

  const check = () => {
    hookTcf()
    const cs = window._iub?.cs
    const expressed = !!cs?.api?.isPreferenceExpressed?.()
    const decided = tcfDecided || expressed
    const marketing = cs?.consent?.purposes?.[MARKETING] === true
    update({ decided, ads: decided && (tcf || marketing) })
  }

  hideFloatingButton()

  // Controllo periodico leggero: coglie la prima scelta e le modifiche da "Preferenze cookie".
  check()
  setInterval(check, 1500)
}

/**
 * Il widget Iubenda aggiunge un pulsante fluttuante in basso a destra che sul telefono copre la
 * barra a tab. Lo impone con uno stile inline !important, quindi si nasconde da codice (e di nuovo
 * se Iubenda lo ricrea). Le preferenze restano raggiungibili da "Preferenze cookie".
 * Meglio ancora: disattivarlo nel pannello Iubenda.
 */
function hideFloatingButton() {
  const hide = () => {
    document.querySelectorAll<HTMLElement>('.iubenda-tp-btn').forEach((el) => {
      if (el.style.getPropertyValue('display') !== 'none') el.style.setProperty('display', 'none', 'important')
    })
  }
  new MutationObserver(hide).observe(document.body, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['style', 'class'],
  })
  hide()
}

/** Riapre le preferenze cookie (link nel Profilo e nella schermata iniziale). */
export function openConsentPreferences() {
  window._iub?.cs?.api?.openPreferences?.()
}

export const privacyPolicyUrl = (id: number) => `https://www.iubenda.com/privacy-policy/${id}`
export const cookiePolicyUrl = (id: number) => `https://www.iubenda.com/privacy-policy/${id}/cookie-policy`
