/**
 * Conferma della maggiore età e accettazione delle regole d'uso (public/regole.html).
 * Resta su questo dispositivo; se le regole cambiano in modo sostanziale si alza TERMS_VERSION
 * e la conferma viene richiesta di nuovo.
 */
const KEY = 'duepassiqui.terms'
export const TERMS_VERSION = 1

export function termsAccepted(): boolean {
  try {
    return Number(localStorage.getItem(KEY)) >= TERMS_VERSION
  } catch {
    return false
  }
}

export function acceptTerms() {
  try {
    localStorage.setItem(KEY, String(TERMS_VERSION))
  } catch {
    /* ignora: la conferma vale per questa sessione */
  }
  accepted = true
}

let accepted = false
/** Accettate in questa sessione o in precedenza. */
export const hasAccepted = () => accepted || termsAccepted()
