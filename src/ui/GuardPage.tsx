import { useEffect, useMemo, useState } from 'react'
import { SimplePool } from 'nostr-tools/pool'
import { getPublicKey, type NostrEvent } from 'nostr-tools/pure'
import * as nip17 from 'nostr-tools/nip17'
import { HOME_QUIET_MS, HOME_SIGNAL_ALARM_MS, INBOX_POOL } from '../lib/config'
import { decodePayload } from '../lib/protocol'
import { useI18n } from '../i18n'

/**
 * Pagina del contatto fidato senza app (./#guard=<chiave>.<nickname>).
 * La chiave è dopo il `#`: non arriva al server. La pagina ascolta sui relay le buste NIP-17
 * indirizzate a quella chiave e ricostruisce lo stato: orario di conferma, posizione, aiuto,
 * "tutto ok". L'allarme per la mancata conferma lo calcola questa pagina, finché resta aperta.
 */

type Fix = { lat: number; lon: number; acc: number; at: number }
type GuardState = {
  withNick: string; until: number; status: 'waiting' | 'active' | 'ok' | 'late' | 'sos'; last?: Fix; started?: number
  /** Rientro sicuro (non un appuntamento); arrivo riconosciuto; avviso per mancanza di segnale. */
  home?: boolean; arrived?: boolean; signal?: boolean
}

const hhmm = (t: number) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
const mapUrl = (f: Fix) => `https://www.openstreetmap.org/?mlat=${f.lat.toFixed(6)}&mlon=${f.lon.toFixed(6)}#map=17/${f.lat.toFixed(6)}/${f.lon.toFixed(6)}`

export function GuardPage({ sk, nick }: { sk: Uint8Array; nick: string }) {
  const { t } = useI18n()
  const G = t.guard
  const who = nick || G.someone
  const gpk = useMemo(() => getPublicKey(sk), [sk])
  const [events, setEvents] = useState<{ at: number; p: NonNullable<ReturnType<typeof decodePayload>> }[]>([])
  const [now, setNow] = useState(Date.now())
  const [notify, setNotify] = useState(typeof Notification !== 'undefined' && Notification.permission === 'granted')

  useEffect(() => {
    document.title = G.title(who)
    const pool = new SimplePool({ enableReconnect: true })
    const seen = new Set<string>()
    const sub = pool.subscribe(INBOX_POOL, { kinds: [1059], '#p': [gpk] }, {
      onevent: (ev: NostrEvent) => {
        if (seen.has(ev.id)) return
        seen.add(ev.id)
        try {
          const rumor = nip17.unwrapEvent(ev, sk)
          const p = decodePayload(rumor.content)
          if (p && (p.t === 'safe' || p.t === 'safe-u' || p.t === 'safe-sos')) {
            setEvents((list) => [...list, { at: 'at' in p ? p.at : rumor.created_at * 1000, p }])
          }
        } catch {
          /* non per noi */
        }
      },
    })
    const timer = setInterval(() => setNow(Date.now()), 5_000)
    return () => {
      sub.close()
      pool.destroy()
      clearInterval(timer)
    }
  }, [gpk, sk, who, G])

  // Stato ricostruito dai messaggi, nell'ordine in cui sono stati scritti.
  const st = useMemo<GuardState>(() => {
    let s: GuardState = { withNick: '—', until: 0, status: 'waiting' }
    for (const { at, p } of [...events].sort((a, b) => a.at - b.at)) {
      if (p.t === 'safe') {
        if (p.on) s = { ...s, withNick: p.with, until: p.until, status: s.status === 'sos' ? 'sos' : 'active', started: s.started ?? at, home: p.m === 'home' }
        else s = { ...s, status: 'ok', arrived: !!p.arr }
      } else if (p.t === 'safe-u' || p.t === 'safe-sos') {
        const fix = p.acc >= 0 ? { lat: p.lat, lon: p.lon, acc: p.acc, at: p.at } : s.last
        s = { ...s, last: fix, ...(p.t === 'safe-sos' && s.status !== 'ok' ? { status: 'sos' as const } : {}) }
      }
    }
    if (s.status === 'active' && s.until && now > s.until) s = { ...s, status: 'late' }
    // Rientro: troppo tempo senza posizioni (telefono spento, scarico, rubato).
    if (s.status === 'active' && s.home && now - (s.last?.at ?? s.started ?? now) > HOME_SIGNAL_ALARM_MS) s = { ...s, status: 'late', signal: true }
    return s
  }, [events, now])

  // Allarme: notifica e vibrazione quando passa a "aiuto" o "non ha confermato".
  useEffect(() => {
    if (st.status !== 'sos' && st.status !== 'late') {
      document.title = st.status === 'ok' ? `✓ ${st.home ? (st.arrived ? G.arrived(who) : G.okHome(who)) : G.ok(who)}` : st.home ? G.titleHome(who) : G.title(who)
      return
    }
    const title = st.status === 'sos' ? G.sos(who) : st.signal ? G.signal(who) : st.home ? G.lateHome(who) : G.late(who)
    document.title = `⚠ ${title}`
    try {
      navigator.vibrate?.([400, 200, 400, 200, 400])
      if (notify) new Notification(title, { body: G.alarmHint, requireInteraction: true, tag: 'duepassiqui-guard' })
    } catch {
      /* non supportato */
    }
  }, [st.status, st.signal, st.home, st.arrived, notify, who, G])

  const ago = (ts: number) => {
    const m = Math.round((now - ts) / 60_000)
    return m < 1 ? G.justNow : G.minAgo(m)
  }

  return (
    <div className={`guard-page ${st.status}`}>
      <header className="guard-head">
        <img src="./icon.svg" alt="" width="28" height="28" />
        <b>DuePassiQui</b>
      </header>
      <main className="guard-card">
        {st.status === 'waiting' ? (
          <>
            <div className="guard-icon wait">…</div>
            <h1>{G.waiting(who)}</h1>
            <p className="muted">{G.waitingHint}</p>
          </>
        ) : (
          <>
            <div className={`guard-icon ${st.status}`}>{st.status === 'ok' ? '✓' : st.status === 'active' ? '♡' : '!'}</div>
            <h1>
              {st.status === 'sos'
                ? G.sos(who)
                : st.status === 'late'
                  ? st.signal
                    ? G.signal(who)
                    : st.home
                      ? G.lateHome(who)
                      : G.late(who)
                  : st.status === 'ok'
                    ? st.home
                      ? st.arrived
                        ? G.arrived(who)
                        : G.okHome(who)
                      : G.ok(who)
                    : st.home
                      ? G.activeHome(who)
                      : G.active(who, st.withNick)}
            </h1>
            {st.status === 'active' && <p className="guard-until">{st.home ? G.untilHome(hhmm(st.until)) : G.until(hhmm(st.until))}</p>}
            {st.status === 'active' && st.home && now - (st.last?.at ?? st.started ?? now) > HOME_QUIET_MS && (
              <p className="guard-quiet">{G.quiet(Math.floor((now - (st.last?.at ?? st.started ?? now)) / 60_000))}</p>
            )}
            {(st.status === 'sos' || st.status === 'late') && <p className="guard-alarm-hint">{G.alarmHint}</p>}
            <div className="guard-fix">
              {st.last ? (
                <>
                  <span>{G.lastFix(ago(st.last.at))}</span>
                  <a className="guard-map" href={mapUrl(st.last)} target="_blank" rel="noopener noreferrer">
                    {G.map}
                  </a>
                </>
              ) : (
                <span className="muted">{G.noFix}</span>
              )}
            </div>
          </>
        )}
        {st.status !== 'ok' && (
          <div className="guard-notes">
            {!notify && typeof Notification !== 'undefined' && Notification.permission !== 'denied' && (
              <button className="guard-btn" onClick={() => void Notification.requestPermission().then((p) => setNotify(p === 'granted'))}>
                {G.enableNotify}
              </button>
            )}
            <p className="muted small">{G.keepOpen}</p>
          </div>
        )}
      </main>
      <footer className="guard-foot muted small">{G.privacy}</footer>
    </div>
  )
}
