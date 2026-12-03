import { useState } from 'react'
import { useI18n, currentLang } from '../i18n'
import { session } from '../lib/session'
import { IconCheck } from './icons'
import { useSession, useTick } from './common'

/** Distanza arrotondata: niente precisione che permetta di risalire alla posizione. */
function fmtDist(m: number, acc: number, L: ReturnType<typeof useI18n>['t']['near']) {
  if (m < Math.max(25, acc * 0.6)) return L.veryClose
  const loc = currentLang()
  if (m < 100) return L.about(`${Math.round(m / 10) * 10} m`)
  if (m < 1000) return L.about(`${Math.round(m / 50) * 50} m`)
  return L.about(`${(m / 1000).toLocaleString(loc, { maximumFractionDigits: 1 })} km`)
}

/** Barra dell'avvicinamento sotto l'intestazione della chat. */
export function NearBar({ pubkey }: { pubkey: string }) {
  const st = useSession()
  const { t } = useI18n()
  const L = t.near
  useTick(5000)
  const a = st.approach[pubkey]
  const nick = st.convs[pubkey]?.profile.nick ?? '—'
  if (!a) return null
  if (a.phase === 'asking') {
    return (
      <div className="near-bar">
        <span className="grow small">{L.asking}</span>
        <button className="chip" onClick={() => session.stopApproach(pubkey)}>
          {t.common.cancel}
        </button>
      </div>
    )
  }
  if (a.phase === 'incoming') {
    return (
      <div className="near-bar ask">
        <span className="grow small">{L.incoming(nick)}</span>
        <button className="chip" onClick={() => session.stopApproach(pubkey)}>
          {t.chats.decline}
        </button>
        <button className="chip answer" onClick={() => session.askApproach(pubkey)}>
          {L.accept}
        </button>
      </div>
    )
  }
  const left = Math.max(1, Math.round((a.exp - Date.now()) / 60_000))
  return (
    <div className="near-bar active">
      <span className="near-pulse" />
      <span className="grow">
        <b>{a.dist === undefined ? L.waiting : fmtDist(a.dist, a.acc ?? 0, L)}</b>
        {a.trend && a.dist !== undefined && <span className={`near-trend ${a.trend}`}> · {a.trend === 'closer' ? L.closer : L.further}</span>}
        <span className="small muted-inline"> · {L.left(left)}</span>
      </span>
      <button className="chip" onClick={() => session.stopApproach(pubkey)}>
        {L.stop}
      </button>
    </div>
  )
}

/** Foglio della verifica di persona: mostra il codice o scrivilo. */
export function VerifySheet({ pubkey, onClose }: { pubkey: string; onClose: () => void }) {
  const st = useSession()
  const { t } = useI18n()
  const V = t.verify
  const [mode, setMode] = useState<'pick' | 'show' | 'enter'>('pick')
  const [code, setCode] = useState<string | null>(null)
  const [typed, setTyped] = useState('')
  const [sent, setSent] = useState(false)
  const verified = !!st.convs[pubkey]?.verified
  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet group-sheet verify-sheet" onClick={(e) => e.stopPropagation()} role="dialog" aria-label={V.title}>
        <div className="sheet-title">{V.title}</div>
        {verified ? (
          <p className="verified-done">
            <IconCheck size={20} /> {V.done}
          </p>
        ) : mode === 'pick' ? (
          <>
            <p className="muted small">{V.hint}</p>
            <div className="pick-list">
              <button className="pick" onClick={() => (setCode(session.verifyCode(pubkey)), setMode('show'))}>
                {V.show}
              </button>
              <button className="pick" onClick={() => setMode('enter')}>
                {V.enter}
              </button>
            </div>
          </>
        ) : mode === 'show' ? (
          <>
            <div className="verify-code" aria-live="polite">
              {code}
            </div>
            <p className="muted small">{V.codeHint}</p>
          </>
        ) : (
          <form
            className="verify-enter"
            onSubmit={(e) => {
              e.preventDefault()
              if (!/^[0-9]{4}$/.test(typed)) return
              session.submitVerifyCode(pubkey, typed)
              setSent(true)
              setTyped('')
            }}
          >
            <input
              autoFocus
              inputMode="numeric"
              pattern="[0-9]{4}"
              maxLength={4}
              placeholder={V.ph}
              value={typed}
              onChange={(e) => (setTyped(e.target.value.replace(/\D/g, '').slice(0, 4)), setSent(false))}
            />
            <button className="primary" disabled={typed.length !== 4}>
              {V.send}
            </button>
            {sent && <p className="muted small">…</p>}
          </form>
        )}
        <button className="ghost" onClick={onClose}>
          {t.devices.close}
        </button>
      </div>
    </div>
  )
}
