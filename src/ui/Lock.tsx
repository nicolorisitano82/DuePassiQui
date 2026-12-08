import { useEffect, useState } from 'react'
import { useI18n } from '../i18n'
import { LOCK_AFTER, PIN_MAX, PIN_MIN, checkPin, hasPin, lockAfter, lockNow, removePin, setLockAfter, setPin, useLocked, validPin, waitLeft, wipeAll } from '../lib/lock'

/** Schermata che copre tutta l'app finché non si inserisce il PIN. */
export function LockGate() {
  const locked = useLocked()
  const L = useI18n().t.lock
  const [pin, setPinText] = useState('')
  const [err, setErr] = useState('')
  const [wait, setWait] = useState(waitLeft())
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!locked) return
    setPinText('')
    setErr('')
  }, [locked])
  useEffect(() => {
    if (!locked || wait <= 0) return
    const t = setTimeout(() => setWait(waitLeft()), 1000)
    return () => clearTimeout(t)
  }, [locked, wait])

  if (!locked) return null
  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (busy || wait > 0 || !pin) return
    setBusy(true)
    const ok = await checkPin(pin)
    setBusy(false)
    if (!ok) {
      setPinText('')
      setWait(waitLeft())
      setErr(L.wrong)
    }
  }
  return (
    <div className="lock-screen" role="dialog" aria-modal="true" aria-label={L.title}>
      <form onSubmit={submit}>
        <h2>{L.enter}</h2>
        <input
          autoFocus
          type="password"
          inputMode="numeric"
          autoComplete="off"
          maxLength={PIN_MAX}
          value={pin}
          onChange={(e) => setPinText(e.target.value.replace(/\D/g, ''))}
          aria-label={L.enter}
        />
        {wait > 0 ? <p className="muted small">{L.wait(wait)}</p> : err && <p className="muted small">{err}</p>}
        <button className="pill-btn" type="submit" disabled={busy || wait > 0 || pin.length < PIN_MIN}>
          {L.unlock}
        </button>
        <button type="button" className="link" onClick={() => confirm(L.forgotConfirm) && wipeAll()}>
          {L.forgot}
        </button>
      </form>
    </div>
  )
}

/** Impostazioni del blocco, nella scheda Profilo. */
export function AppLockSettings() {
  const L = useI18n().t.lock
  const [on, setOn] = useState(hasPin())
  const [open, setOpen] = useState(false)
  const [a, setA] = useState('')
  const [b, setB] = useState('')
  const [msg, setMsg] = useState('')
  const [after, setAfter] = useState<number>(lockAfter())

  const save = async () => {
    if (!validPin(a)) return setMsg(L.newPin(PIN_MIN, PIN_MAX))
    if (a !== b) return setMsg(L.mismatch)
    await setPin(a, after)
    setOn(true)
    setOpen(false)
    setA('')
    setB('')
    setMsg('')
  }
  const off = async () => {
    if (!a) return
    if (await removePin(a)) {
      setOn(false)
      setOpen(false)
      setMsg('')
    } else setMsg(L.wrong)
    setA('')
  }
  return (
    <div className="applock">
      <b>{L.title}</b>
      <span className="muted small">{L.hint}</span>
      {on ? (
        <>
          <label className="small">
            {L.after}{' '}
            <select value={after} onChange={(e) => (setAfter(+e.target.value), setLockAfter(+e.target.value))}>
              {LOCK_AFTER.map((s) => (
                <option key={s} value={s}>{L.afterLabel(s)}</option>
              ))}
            </select>
          </label>
          {open ? (
            <>
              <input type="password" inputMode="numeric" maxLength={PIN_MAX} placeholder={L.offPrompt} value={a} onChange={(e) => setA(e.target.value.replace(/\D/g, ''))} />
              <div className="row">
                <button className="pill-btn" onClick={() => void off()}>{L.off}</button>
                <button className="link" onClick={() => (setOpen(false), setA(''), setMsg(''))}>{L.cancel}</button>
              </div>
            </>
          ) : (
            <div className="row">
              <button className="pill-btn" onClick={lockNow}>{L.lockNow}</button>
              <button className="link" onClick={() => setOpen(true)}>{L.off}</button>
            </div>
          )}
        </>
      ) : open ? (
        <>
          <input type="password" inputMode="numeric" maxLength={PIN_MAX} placeholder={L.newPin(PIN_MIN, PIN_MAX)} value={a} onChange={(e) => setA(e.target.value.replace(/\D/g, ''))} />
          <input type="password" inputMode="numeric" maxLength={PIN_MAX} placeholder={L.confirmPin} value={b} onChange={(e) => setB(e.target.value.replace(/\D/g, ''))} />
          <div className="row">
            <button className="pill-btn" onClick={() => void save()}>{L.save}</button>
            <button className="link" onClick={() => (setOpen(false), setMsg(''))}>{L.cancel}</button>
          </div>
        </>
      ) : (
        <button className="pill-btn" onClick={() => setOpen(true)}>{L.set}</button>
      )}
      {msg && <span className="muted small">{msg}</span>}
    </div>
  )
}
