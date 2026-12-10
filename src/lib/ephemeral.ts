import { finalizeEvent, generateSecretKey, type NostrEvent } from 'nostr-tools/pure'
import * as nip59 from 'nostr-tools/nip59'
import * as nip44 from 'nostr-tools/nip44'

/**
 * Busta effimera: come una busta NIP-17 (sigillo firmato dentro, cifrata due volte, firmata
 * fuori da una chiave a caso) ma di tipo 21059, nell'intervallo degli eventi effimeri: i relay la
 * inoltrano a chi ascolta in quel momento e non la salvano. Per i segnali che non servono dopo
 * (es. "sono online"): nessuno spazio occupato sui relay, nessuna traccia.
 */
export const KIND_EPHEMERAL_WRAP = 21059

export function ephemeralWrap(content: string, sk: Uint8Array, to: string): NostrEvent {
  const rumor = nip59.createRumor({ kind: 14, content, tags: [['p', to]] }, sk)
  const seal = nip59.createSeal(rumor, sk, to)
  const rk = generateSecretKey()
  return finalizeEvent(
    {
      kind: KIND_EPHEMERAL_WRAP,
      content: nip44.encrypt(JSON.stringify(seal), nip44.getConversationKey(rk, to)),
      created_at: Math.floor(Date.now() / 1000),
      tags: [['p', to]],
    },
    rk,
  )
}

/** Apre una busta normale (1059) o effimera (21059): stesso formato dentro. */
export function unwrapAny(wrap: NostrEvent, sk: Uint8Array) {
  return nip59.unwrapEvent(wrap.kind === KIND_EPHEMERAL_WRAP ? { ...wrap, kind: 1059 } : wrap, sk)
}
