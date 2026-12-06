import type { SimplePool } from 'nostr-tools/pool'

/**
 * Connessioni ai relay "vive" anche dopo il background.
 *
 * Con l'app aggiunta alla schermata Home il processo resta in vita a lungo nel multitasking: al
 * ritorno le WebSocket possono risultare ancora aperte ma essere morte (il sistema le ha tagliate
 * mentre la pagina era congelata). nostr-tools se ne accorge solo col ping, ogni 29 s più 20 s di
 * attesa, e poi riprova dopo 10 s: quasi un minuto in cui non arrivano annunci né messaggi.
 * Qui: tentativi di riconnessione più rapidi e, alla ripresa, verifica immediata di ogni relay
 * con una richiesta fittizia; chi non risponde entro pochi secondi viene riaperto subito (le
 * sottoscrizioni attive ripartono da sole alla riconnessione).
 */

type RelayInternals = {
  url: string
  ws?: WebSocket
  connected: boolean
  resubscribeBackoff: number[]
  connect: () => Promise<void>
  handleHardClose: (reason: string) => void
  subscribe: (
    filters: { ids: string[]; limit: number }[],
    params: { label?: string; oneose?: () => void; onclose?: () => void; eoseTimeout?: number },
  ) => { close: () => void }
}

type PoolInternals = {
  relays: Map<string, RelayInternals>
  ensureRelay: (url: string, params?: unknown) => Promise<RelayInternals>
}

/** Primo nuovo tentativo dopo 1 s invece di 10 s. */
const BACKOFF = [1_000, 2_000, 5_000, 10_000, 20_000, 30_000, 60_000]

const CHECK_TIMEOUT_MS = 3_000
const DUMMY_ID = '0'.repeat(64)

/** Riconnessione rapida per tutti i relay del pool (da chiamare subito dopo averlo creato). */
export function fastReconnect(pool: SimplePool) {
  const p = pool as unknown as PoolInternals
  const ensure = p.ensureRelay.bind(pool)
  p.ensureRelay = (url, params) => {
    const r = ensure(url, params)
    // Il relay appena creato è già nella mappa (connect è asincrono): si imposta subito.
    for (const relay of p.relays.values()) {
      if (relay.resubscribeBackoff[0] !== BACKOFF[0]) relay.resubscribeBackoff = [...BACKOFF]
    }
    return r
  }
}

/** Il relay risponde a una richiesta? (EOSE o chiusura entro il tempo limite) */
function answers(relay: RelayInternals): Promise<boolean> {
  return new Promise((resolve) => {
    let sub: { close: () => void } | undefined
    let settled = false
    const done = (ok: boolean) => {
      // Una sola risposta: chiudere la richiesta fa scattare onclose, che non deve contare.
      if (settled) return
      settled = true
      resolve(ok)
      clearTimeout(timer)
      try {
        sub?.close()
      } catch {
        /* già chiusa */
      }
    }
    const timer = setTimeout(() => done(false), CHECK_TIMEOUT_MS)
    try {
      sub = relay.subscribe([{ ids: [DUMMY_ID], limit: 1 }], {
        label: 'dpq-health',
        oneose: () => done(true),
        onclose: () => done(true),
        eoseTimeout: CHECK_TIMEOUT_MS + 1_000,
      })
    } catch {
      done(false)
    }
  })
}

/** Riapre subito la connessione a un relay (senza aspettare la chiusura della vecchia). */
function reopen(relay: RelayInternals) {
  const ws = relay.ws
  try {
    relay.handleHardClose('stale connection')
  } catch {
    /* versione di nostr-tools diversa: resta il ping */
  }
  if (ws) {
    ws.onmessage = null
    try {
      ws.close()
    } catch {
      /* già chiusa */
    }
  }
  relay.connect().catch(() => {})
}

/**
 * Alla ripresa: riapre subito i relay caduti (senza attendere il ritardo dei tentativi) e quelli
 * che sembrano aperti ma non rispondono. Ritorna quanti erano bloccati.
 */
export async function healRelays(pool: SimplePool): Promise<number> {
  const relays = [...(pool as unknown as PoolInternals).relays.values()]
  const res = await Promise.all(
    relays.map(async (relay) => {
      if (!relay.connected || relay.ws?.readyState !== WebSocket.OPEN) {
        // Caduto e in attesa del prossimo tentativo: si riconnette ora (se sta già connettendo,
        // connect() restituisce lo stesso tentativo).
        relay.connect().catch(() => {})
        return 0
      }
      if (await answers(relay)) return 0
      reopen(relay)
      return 1
    }),
  )
  return res.reduce<number>((a, b) => a + b, 0)
}
