import type { Conv } from './session'

/**
 * La tua costellazione: le persone conosciute diventano stelle. Resta SOLO su questo dispositivo
 * (localStorage), anche dopo "Disattiva", finché non la svuoti dal Profilo.
 *  - 'met':  incontrata di persona (verifica con il codice): stella grande;
 *  - 'chat': conversazione vera (almeno 5 messaggi a testa): stella piccola.
 */
export type Star = { pk: string; nick: string; at: number; kind: 'met' | 'chat' }

const KEY = 'duepassiqui.stars'
const MAX = 300

export function loadStars(): Star[] {
  try {
    const x = JSON.parse(localStorage.getItem(KEY) ?? '[]')
    return Array.isArray(x) ? x.filter((s) => s && typeof s.pk === 'string' && typeof s.nick === 'string') : []
  } catch {
    return []
  }
}

function save(list: Star[]) {
  try {
    localStorage.setItem(KEY, JSON.stringify(list.slice(-MAX)))
  } catch {
    /* ignora */
  }
}

/** Aggiunge o promuove una stella (una chat diventa "incontro" con la verifica). */
export function addStar(s: Star) {
  const list = loadStars()
  const i = list.findIndex((x) => x.pk === s.pk)
  if (i >= 0) {
    if (list[i].kind === 'chat' && s.kind === 'met') list[i] = { ...list[i], kind: 'met' }
    else return
  } else list.push(s)
  save(list)
}

/** Dalle chat aperte: chi ha scambiato almeno 5 messaggi a testa diventa una stella. */
export function syncStarsFromChats(convs: Record<string, Conv>) {
  for (const c of Object.values(convs)) {
    if (c.group) continue
    const mine = c.messages.filter((m) => m.from === 'me').length
    const theirs = c.messages.filter((m) => m.from === 'them').length
    if (c.verified) addStar({ pk: c.pubkey, nick: c.profile.nick, at: c.updatedAt, kind: 'met' })
    else if (mine >= 5 && theirs >= 5) addStar({ pk: c.pubkey, nick: c.profile.nick, at: c.updatedAt, kind: 'chat' })
  }
}

export function clearStars() {
  save([])
}
