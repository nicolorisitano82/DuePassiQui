import { useEffect } from 'react'
import { useI18n } from '../i18n'
import { forgetBlocks, resetIdentity, setTrust, similarToBlocked, useTrust, type MinVouches } from '../lib/identity'
import type { Profile } from '../lib/protocol'
import { session } from '../lib/session'
import { useSession } from './common'

/**
 * Segni di fiducia su un profilo: "Nuovo" (nessun attestato), "Incontrato di persona da N"
 * (con quanti di questi conosci anche tu), avviso se somiglia a qualcuno che hai bloccato.
 */
export function TrustBadges({ pubkey, profile }: { pubkey: string; profile: Profile }) {
  const st = useSession()
  useTrust()
  const T = useI18n().t.trust
  const rep = st.reputation[pubkey]
  const long = st.peers[pubkey]?.rep
  const similar = similarToBlocked(pubkey, profile)
  useEffect(() => void session.lookupRep(pubkey), [pubkey])
  return (
    <div className="trust-row">
      {rep && rep.count > 0 ? (
        <span className="trust-tag met" title={T.metHint}>
          ✓ {T.met(rep.count)}
          {rep.known > 0 && <b> · {T.known(rep.known)}</b>}
        </span>
      ) : (
        rep && <span className="trust-tag new" title={long ? T.newLongHint : T.newHint}>{T.new}</span>
      )}
      {long && <span className="trust-tag long" title={T.longHint}>{T.longTag}</span>}
      {similar && <span className="trust-tag warn" title={T.similarHint}>{T.similar}</span>}
    </div>
  )
}

/** Profilo: identità con reputazione, filtri, memoria dei blocchi. */
export function TrustSettings() {
  const st = useSession()
  const tr = useTrust()
  const T = useI18n().t.trust
  const me = session.me
  const usingLong = session.isLongIdentity()
  useEffect(() => {
    if (me && usingLong) void session.lookupRep(me)
  }, [me, usingLong])
  const mine = me ? st.reputation[me] : undefined
  const created = tr.identity ? new Date(tr.identity.created).toLocaleDateString() : null
  const pending = tr.trust.long !== usingLong && st.status !== 'idle'

  return (
    <section className="card">
      <h2>{T.title}</h2>

      <label className="toggle">
        <input type="checkbox" checked={tr.trust.long} onChange={(e) => setTrust({ long: e.target.checked })} />
        <span>
          <b>{T.long}</b>
          <span className="muted small">{T.longText}</span>
        </span>
      </label>
      {pending && <p className="note small">{T.nextTime}</p>}
      {tr.identity && (
        <div className="trust-me">
          <p className="small">
            {T.since(created ?? '')}
            {usingLong && mine && ` · ${T.metMe(mine.count)}`}
          </p>
          <button
            className="link danger"
            onClick={() => {
              if (confirm(T.resetConfirm)) resetIdentity()
            }}
          >
            {T.reset}
          </button>
        </div>
      )}

      <label className="field">
        <span>{T.show}</span>
        <div className="radius" role="radiogroup" aria-label={T.show}>
          {([0, 1, 3] as MinVouches[]).map((n) => (
            <button
              key={n}
              type="button"
              role="radio"
              aria-checked={tr.trust.minVouches === n}
              className={`chip ${tr.trust.minVouches === n ? 'on' : ''}`}
              onClick={() => setTrust({ minVouches: n })}
            >
              {n === 0 ? T.everyone : T.atLeast(n)}
            </button>
          ))}
        </div>
      </label>

      <label className="toggle">
        <input type="checkbox" checked={tr.trust.verifiedRequests} onChange={(e) => setTrust({ verifiedRequests: e.target.checked })} />
        <span>
          <b>{T.requests}</b>
          <span className="muted small">{T.requestsHint}</span>
        </span>
      </label>

      <div className="trust-me">
        <p className="small muted">{T.blocks(tr.blocks.length)}</p>
        {tr.blocks.length > 0 && (
          <button className="link" onClick={() => confirm(T.forgetConfirm) && forgetBlocks()}>
            {T.forget}
          </button>
        )}
      </div>
      <p className="muted small">{T.howItWorks}</p>
    </section>
  )
}
