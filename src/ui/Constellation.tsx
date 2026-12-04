import { useMemo, useRef, useState } from 'react'
import { useI18n } from '../i18n'
import { clearStars, loadStars, syncStarsFromChats, type Star } from '../lib/stars'
import { ConstellationScene } from '../three/ConstellationScene'
import { useSession } from './common'

/** Scheda nel Profilo: quante stelle, e il pulsante per aprire la costellazione. */
export function ConstellationCard() {
  const st = useSession()
  const C = useI18n().t.stars
  const [open, setOpen] = useState(false)
  const [rev, setRev] = useState(0)
  // Le chat attuali aggiornano la costellazione (resta salvata sul dispositivo).
  const stars = useMemo(() => {
    syncStarsFromChats(st.convs)
    return loadStars()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [st.convs, rev])
  const met = stars.filter((s) => s.kind === 'met').length
  return (
    <section className="card constellation-card">
      <h2>{C.title}</h2>
      <p className="muted small">{stars.length ? C.count(stars.length, met) : C.empty}</p>
      <div className="actions">
        {stars.length > 0 && (
          <button className="link small danger" onClick={() => confirm(C.clearConfirm) && (clearStars(), setRev((r) => r + 1))}>
            {C.clear}
          </button>
        )}
        <button className="pill-btn tinted" disabled={!stars.length} onClick={() => setOpen(true)}>
          {C.open}
        </button>
      </div>
      {open && <ConstellationView stars={stars} onClose={() => setOpen(false)} />}
    </section>
  )
}

function ConstellationView({ stars, onClose }: { stars: Star[]; onClose: () => void }) {
  const C = useI18n().t.stars
  const [picked, setPicked] = useState<Star | null>(null)
  const capture = useRef<(() => string | null) | null>(null)
  const met = stars.filter((s) => s.kind === 'met').length

  const share = async () => {
    const url = capture.current?.()
    if (!url) return
    const blob = await (await fetch(url)).blob()
    const file = new File([blob], 'costellazione.png', { type: 'image/png' })
    const nav = navigator as Navigator & { canShare?: (d: ShareData) => boolean }
    if (nav.canShare?.({ files: [file] })) {
      await navigator.share({ files: [file], text: C.shareText(stars.length) }).catch(() => {})
    } else {
      const a = document.createElement('a')
      a.href = url
      a.download = 'costellazione.png'
      a.click()
    }
  }

  return (
    <div className="constellation" role="dialog" aria-label={C.title}>
      <ConstellationScene className="constellation-scene" stars={stars} onPick={setPicked} captureRef={(fn) => (capture.current = fn)} />
      <div className="constellation-top">
        <h2>{C.title}</h2>
        <p>{C.count(stars.length, met)}</p>
      </div>
      <div className="constellation-bottom">
        <p className="constellation-pick">
          {picked ? (
            <>
              <b>{picked.nick}</b> · {picked.kind === 'met' ? C.met : C.chat} · {new Date(picked.at).toLocaleDateString()}
            </>
          ) : (
            C.tapHint
          )}
        </p>
        <div className="constellation-actions">
          <button className="pill-btn" onClick={() => void share()}>
            {C.share}
          </button>
          <button className="pill-btn" onClick={onClose}>
            {C.close}
          </button>
        </div>
        <small>{C.privacy}</small>
      </div>
    </div>
  )
}
