import { useState } from 'react'
import { useI18n } from '../i18n'
import { session, type ReportReason } from '../lib/session'
import { IconAlert } from './icons'
import { useSession } from './common'

const REASONS: ReportReason[] = ['spam', 'harass', 'fake', 'other']

/**
 * "Blocca e segnala": blocca sempre; se si sceglie un motivo pubblica anche la segnalazione per
 * chi è in zona (anonima, a scadenza). Funziona anche senza posizione: in quel caso solo blocco.
 */
export function ReportSheet({ pubkey, onClose, onDone }: { pubkey: string; onClose: () => void; onDone?: () => void }) {
  const { t } = useI18n()
  const R = t.report
  const [busy, setBusy] = useState(false)
  const finish = async (reason: ReportReason | null) => {
    setBusy(true)
    if (reason) await session.report(pubkey, reason)
    session.block(pubkey)
    setBusy(false)
    onClose()
    onDone?.()
  }
  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet group-sheet" onClick={(e) => e.stopPropagation()} role="dialog" aria-label={R.title}>
        <div className="sheet-title">{R.title}</div>
        <div className="pick-list">
          {REASONS.map((r) => (
            <button key={r} className="pick" disabled={busy} onClick={() => void finish(r)}>
              {R.reasons[r]}
            </button>
          ))}
        </div>
        <p className="muted small">{R.hint}</p>
        <button className="ghost" disabled={busy} onClick={() => void finish(null)}>
          {R.blockOnly}
        </button>
        <button className="ghost" disabled={busy} onClick={onClose}>
          {t.common.cancel}
        </button>
      </div>
    </div>
  )
}

/** Avviso "Segnalato da N persone in zona" (solo sopra la soglia). */
export function ReportWarn({ pubkey }: { pubkey: string }) {
  useSession() // si aggiorna quando arrivano segnalazioni
  const R = useI18n().t.report
  const n = session.reportCount(pubkey)
  if (!n) return null
  return (
    <p className="report-warn">
      <IconAlert size={14} strokeWidth={2.2} /> {R.warn(n)}
    </p>
  )
}
