import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useI18n } from '../i18n'
import { IconChat, IconLock, IconNearby, IconSparkle } from './icons'

/**
 * Guida del primo accesso: quattro schede a schermo intero, si scorrono col dito o coi
 * pulsanti, "Salta" sempre visibile. Compare una volta sola; dal Profilo si può rivedere.
 */
const KEY = 'duepassiqui.tour'
const OPEN_EVENT = 'duepassiqui:tour'

const seen = () => {
  try {
    return !!localStorage.getItem(KEY)
  } catch {
    return true // storage bloccato: meglio non riproporla a ogni apertura
  }
}

/** Riapre la guida (dal Profilo). */
export const openTour = () => window.dispatchEvent(new Event(OPEN_EVENT))

const ICONS: ReactNode[] = [
  <IconNearby key="n" />,
  <IconChat key="c" />,
  <IconSparkle key="s" />,
  <IconLock key="l" />,
]

export function Tour() {
  const T = useI18n().t.tour
  const [open, setOpen] = useState(() => !seen() && !location.hash.startsWith('#invite=') && !location.hash.startsWith('#event=') && !location.hash.startsWith('#biz='))
  const [i, setI] = useState(0)
  const touch = useRef<number | null>(null)
  const nextRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    const onOpen = () => (setI(0), setOpen(true))
    window.addEventListener(OPEN_EVENT, onOpen)
    return () => window.removeEventListener(OPEN_EVENT, onOpen)
  }, [])

  const last = T.slides.length - 1
  const close = () => {
    try {
      localStorage.setItem(KEY, '1')
      // La scheda "Ecco come funziona" nei Vicini direbbe le stesse cose.
      localStorage.setItem('duepassiqui.welcomed', '1')
    } catch {
      /* storage bloccato */
    }
    setOpen(false)
  }
  const go = (n: number) => setI(Math.max(0, Math.min(last, n)))
  const next = () => (i === last ? close() : go(i + 1))

  useEffect(() => {
    if (!open) return
    nextRef.current?.focus({ preventScroll: true })
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close()
      else if (e.key === 'ArrowRight') go(i + 1)
      else if (e.key === 'ArrowLeft') go(i - 1)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  if (!open) return null
  const s = T.slides[i]
  return (
    <div
      className="tour"
      role="dialog"
      aria-modal="true"
      aria-label={T.label}
      onTouchStart={(e) => (touch.current = e.touches[0].clientX)}
      onTouchEnd={(e) => {
        if (touch.current === null) return
        const dx = e.changedTouches[0].clientX - touch.current
        touch.current = null
        if (dx < -40) go(i + 1)
        else if (dx > 40) go(i - 1)
      }}
    >
      <div className="tour-top">
        <span className="tour-brand">DuePassiQui</span>
        {i < last && (
          <button className="tour-skip" onClick={close}>
            {T.skip}
          </button>
        )}
      </div>
      <div className="tour-body" key={i}>
        <div className={`tour-art art-${i}`} aria-hidden>
          <span className="tour-ring" />
          <span className="tour-ring r2" />
          <span className="tour-icon">{ICONS[i]}</span>
        </div>
        <h2 className="tour-title">{s.title}</h2>
        <p className="tour-text">{s.text}</p>
      </div>
      <div className="tour-foot">
        <div className="tour-dots" role="tablist" aria-label={T.label}>
          {T.slides.map((x, n) => (
            <button
              key={x.title}
              role="tab"
              aria-selected={n === i}
              aria-label={`${n + 1} / ${T.slides.length}`}
              className={n === i ? 'on' : ''}
              onClick={() => go(n)}
            />
          ))}
        </div>
        <button ref={nextRef} className="primary big tour-next" onClick={next}>
          {i === last ? T.start : T.next}
        </button>
      </div>
    </div>
  )
}
