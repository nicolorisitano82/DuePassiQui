import { useState, useSyncExternalStore } from 'react'
import { useI18n } from '../i18n'
import { session, type Msg } from '../lib/session'
import { fmtBytes, type FileXfer } from '../lib/transfer'

type FileMsg = Extract<Msg, { kind: 'file' }>
const SHOW_ENTRIES = 30

function useXfer(fid: string): FileXfer | undefined {
  const tr = session.transfers
  useSyncExternalStore(tr.subscribe, tr.getRev)
  return tr.get(fid)
}

/** Scarica un File con un link temporaneo. */
function saveFile(f: File, name: string) {
  const url = URL.createObjectURL(f)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

function eta(left: number, speed: number): string {
  if (speed <= 0) return ''
  const s = Math.round(left / speed)
  if (s < 60) return `${s} s`
  if (s < 3600) return `${Math.round(s / 60)} min`
  return `${Math.floor(s / 3600)} h ${Math.round((s % 3600) / 60)} min`
}

/** Bolla di un file o di una cartella: proposta, avanzamento, salvataggio. */
export function FileBody({ m }: { m: FileMsg }) {
  const { t } = useI18n()
  const F = t.files
  const x = useXfer(m.id)
  const [busy, setBusy] = useState(false)
  const phase = x?.phase ?? m.end ?? 'gone'
  const folder = !!m.count
  const pct = x && x.size > 0 ? Math.min(100, (x.done / x.size) * 100) : phase === 'done' ? 100 : 0

  const accept = async () => {
    setBusy(true)
    const r = await session.transfers.accept(m.id)
    setBusy(false)
    if (r === 'noSpace') alert(F.noSpace)
    if (r === 'tooBig') alert(F.tooBig)
  }

  const saveAll = async () => {
    for (let i = 0; i < (x?.entries?.length ?? 0); i++) {
      const f = session.transfers.fileOf(m.id, i)
      if (f) saveFile(f, x!.entries![i].p.replace(/\//g, '_'))
      await new Promise((r) => setTimeout(r, 400))
    }
  }

  return (
    <div className="file-card">
      <div className="file-head">
        <span className="file-icon" aria-hidden>
          {folder ? '📁' : '📄'}
        </span>
        <span className="file-meta">
          <span className="file-name">{m.name}</span>
          <span className="file-sub">
            {fmtBytes(m.size)}
            {folder ? ` · ${F.files(m.count!)}` : ''}
          </span>
        </span>
      </div>

      {(phase === 'transferring' || phase === 'connecting' || phase === 'saving') && (
        <div className="file-bar" role="progressbar" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100}>
          <span style={{ width: `${pct}%` }} />
        </div>
      )}

      <div className="file-status small">
        {phase === 'offered' && F.waiting}
        {phase === 'incoming' && F.incoming}
        {phase === 'connecting' && F.connecting(!!x?.stun)}
        {phase === 'transferring' && x && (
          <>
            {F.progress(fmtBytes(x.done), fmtBytes(x.size))}
            {x.speed > 0 && ` · ${F.speed(fmtBytes(x.speed))}`}
            {x.speed > 0 && ` · ${F.left(eta(x.size - x.done, x.speed))}`}
            {x.links > 0 && ` · ${F.links(x.links)}`}
          </>
        )}
        {phase === 'saving' && F.saving}
        {phase === 'done' && (m.from === 'me' ? F.sent : x?.saved ? F.savedThere : '')}
        {phase === 'failed' && (x?.error?.includes('Quota') ? F.noSpace : F.failed)}
        {phase === 'declined' && F.declined}
        {phase === 'cancelled' && F.cancelled}
        {phase === 'gone' && F.gone}
      </div>

      {phase === 'incoming' && (
        <div className="file-actions">
          <button className="pill-btn" disabled={busy} onClick={() => session.transfers.decline(m.id)}>
            {F.decline}
          </button>
          <button className="pill-btn primary" disabled={busy} onClick={() => void accept()}>
            {F.accept}
          </button>
        </div>
      )}
      {(phase === 'offered' || phase === 'connecting' || phase === 'transferring') && (
        <div className="file-actions">
          <button className="pill-btn" onClick={() => session.transfers.cancel(m.id)}>
            {F.cancel}
          </button>
        </div>
      )}
      {phase === 'done' && m.from === 'them' && x?.url && (
        <div className="file-actions">
          <a className="pill-btn primary" href={x.url} download={m.name}>
            {F.save}
          </a>
        </div>
      )}
      {phase === 'done' && m.from === 'them' && x?.entries && (
        <>
          <ul className="file-list">
            {x.entries.slice(0, SHOW_ENTRIES).map((e, i) => (
              <li key={e.p}>
                <span className="grow">{e.p}</span>
                <span className="muted">{fmtBytes(e.s)}</span>
                <button
                  className="link"
                  onClick={() => {
                    const f = session.transfers.fileOf(m.id, i)
                    if (f) saveFile(f, e.p.split('/').pop() ?? 'file')
                  }}
                >
                  {F.save}
                </button>
              </li>
            ))}
            {x.entries.length > SHOW_ENTRIES && <li className="muted">{F.more(x.entries.length - SHOW_ENTRIES)}</li>}
          </ul>
          <div className="file-actions">
            <button className="pill-btn primary" onClick={() => void saveAll()}>
              {F.saveAll}
            </button>
          </div>
        </>
      )}
    </div>
  )
}

/** Si può scegliere una cartella intera (non su iPhone). */
export const canPickFolder = () => typeof document !== 'undefined' && 'webkitdirectory' in document.createElement('input')
