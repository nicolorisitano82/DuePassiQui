import { useState } from 'react'
import { useI18n } from '../i18n'
import { useSession } from './common'
import {
  clearVaultError,
  createWithPasskey,
  createWithWords,
  deleteVault,
  forgetVaultHere,
  keepThisVersion,
  newWords,
  passkeySupported,
  restoreWithPasskey,
  restoreWithWords,
  syncVault,
  takeOtherVersion,
  useVault,
  vaultWords,
} from '../lib/vault'

const when = (s: number) => {
  const d = new Date(s * 1000)
  const today = new Date().toDateString() === d.toDateString()
  return today ? d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : d.toLocaleDateString([], { day: 'numeric', month: 'short' })
}

/** Le 12 parole in griglia numerata. */
function Words({ words }: { words: string }) {
  return (
    <ol className="vault-words">
      {words.split(' ').map((w, i) => (
        <li key={i}>{w}</li>
      ))}
    </ol>
  )
}

/**
 * Profilo salvato (vedi lib/vault.ts): nella schermata iniziale e nel Profilo. Il ripristino
 * sostituisce profilo e impostazioni e ricarica l'app, quindi si fa solo da disattivati.
 */
export function VaultSettings() {
  const L = useI18n().t.vault
  const v = useVault()
  const st = useSession()
  const idle = st.status === 'idle' || st.status === 'error'
  const [draft, setDraft] = useState<string | null>(null) // parole nuove da scrivere
  const [restoring, setRestoring] = useState(false)
  const [typed, setTyped] = useState('')
  const [show, setShow] = useState(false)
  const pk = passkeySupported()

  const err = v.error && <p className="vault-err small" role="alert">{L.err[v.error]}</p>

  if (v.on) {
    const words = show ? vaultWords() : null
    return (
      <div className="vault">
        <b>{L.title}</b>
        <span className="muted small">
          {v.busy ? L.busy : v.lastSync ? (v.relays ? L.saved(v.relays, when(v.lastSync)) : L.savedAt(when(v.lastSync))) : L.never}
          {v.method && ` · ${L.method(v.method)}`}
        </span>
        {v.pending && (
          <div className="vault-pending">
            <span className="small">{L.pending}</span>
            <div className="row">
              <button className="pill-btn" disabled={v.busy} onClick={() => void takeOtherVersion()}>{L.useOther}</button>
              <button className="link" disabled={v.busy} onClick={() => void keepThisVersion()}>{L.keepThis}</button>
            </div>
          </div>
        )}
        {err}
        {words && <Words words={words} />}
        <div className="row">
          <button className="pill-btn" disabled={v.busy || v.pending} onClick={() => void syncVault(true)}>{L.saveNow}</button>
          {v.hasWords && (
            <button className="link" onClick={() => setShow((x) => !x)}>{show ? L.hideWords : L.showWords}</button>
          )}
        </div>
        {v.method === 'passkey' && <span className="muted small">{L.domainNote}</span>}
        <div className="row">
          <button className="link danger" disabled={v.busy} onClick={() => confirm(L.removeConfirm) && void deleteVault()}>{L.remove}</button>
          <button className="link" disabled={v.busy} onClick={forgetVaultHere}>{L.forget}</button>
        </div>
      </div>
    )
  }

  if (draft) {
    return (
      <div className="vault">
        <b>{L.title}</b>
        <span className="muted small">{L.wordsHint}</span>
        <Words words={draft} />
        {err}
        <div className="row">
          <button className="pill-btn" disabled={v.busy} onClick={() => void createWithWords(draft).then(() => setDraft(null))}>
            {v.busy ? L.busy : L.wordsDone}
          </button>
          <button className="link" onClick={() => (setDraft(null), clearVaultError())}>{L.cancel}</button>
        </div>
      </div>
    )
  }

  return (
    <div className="vault">
      <b>{L.title}</b>
      <span className="muted small">{L.hint}</span>
      {err}
      <div className="row wrap">
        {pk && (
          <button className="pill-btn" disabled={v.busy} onClick={() => void createWithPasskey()}>{L.withPasskey}</button>
        )}
        <button className="pill-btn" disabled={v.busy} onClick={() => (clearVaultError(), setDraft(newWords()))}>{L.withWords}</button>
      </div>
      {pk && <span className="muted small">{L.passkeyHint}</span>}
      <details className="vault-restore" open={restoring} onToggle={(e) => setRestoring((e.target as HTMLDetailsElement).open)}>
        <summary>{L.restoreTitle}</summary>
        {!idle ? (
          <p className="muted small">{L.restoreIdle}</p>
        ) : (
          <>
            {pk && (
              <button className="pill-btn" disabled={v.busy} onClick={() => void restoreWithPasskey()}>{L.restorePasskey}</button>
            )}
            <label className="small">
              {L.restoreWords}
              <textarea rows={3} value={typed} placeholder={L.wordsPh} autoCapitalize="none" autoCorrect="off" spellCheck={false} onChange={(e) => setTyped(e.target.value)} />
            </label>
            <button className="pill-btn" disabled={v.busy || typed.trim().split(/\s+/).length < 12} onClick={() => void restoreWithWords(typed)}>
              {v.busy ? L.busy : L.restore}
            </button>
          </>
        )}
      </details>
    </div>
  )
}
