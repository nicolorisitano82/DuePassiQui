import { useState } from 'react'
import { createPortal } from 'react-dom'
import { BIZ_KINDS, type BizKind } from '../lib/biz'
import { MAX_DESCRIPTION, MAX_NICK } from '../lib/config'
import { preciseFix } from '../lib/geo'
import { isValidNick } from '../lib/protocol'
import { session } from '../lib/session'
import { saveShopConfig, shopMissing, useShopConfig, type ShopConfig } from '../lib/shop'
import { acceptTerms, termsAccepted } from '../lib/terms'
import { useI18n } from '../i18n'
import { BizBadge, RadiusPicker, useSession } from './common'
import { Sheet, ShareRow } from './Growth'
import { Qr } from './Qr'

/**
 * Scheda dell'attività: nome, categoria, posizione fissa del negozio, saluto e risposte rapide.
 * `editing`: col negozio già aperto (salva e riannuncia); altrimenti apre il negozio.
 */
export function ShopSetup({ onBack, editing }: { onBack: () => void; editing?: boolean }) {
  const st = useSession()
  const { t } = useI18n()
  const S = t.shop
  const saved = useShopConfig()
  const [name, setName] = useState(saved.info.name)
  const [kind, setKind] = useState<BizKind>(saved.info.kind)
  const [desc, setDesc] = useState(saved.info.description)
  const [address, setAddress] = useState(saved.info.address ?? '')
  const [hours, setHours] = useState(saved.info.hours ?? '')
  const [tags, setTags] = useState((saved.info.tags ?? []).join(', '))
  const [place, setPlace] = useState(saved.place)
  const [acc, setAcc] = useState<number | null>(null)
  const [locating, setLocating] = useState(false)
  const [placeErr, setPlaceErr] = useState(false)
  const [radius, setRadius] = useState(saved.radius)
  const [greeting, setGreeting] = useState(saved.greeting)
  const [quick, setQuick] = useState(saved.quick.join(', '))
  const [adult, setAdult] = useState(termsAccepted())

  const split = (x: string) => x.split(',').map((y) => y.trim()).filter(Boolean)
  const cfg: ShopConfig = {
    info: { name, kind, description: desc, address, hours, tags: split(tags) },
    place, radius, greeting, quick: split(quick),
  }
  const missing = shopMissing(cfg)

  const locate = () => {
    setLocating(true)
    setPlaceErr(false)
    preciseFix()
      .then((f) => {
        setPlace({ lat: f.lat, lon: f.lon })
        setAcc(Math.round(f.acc))
      })
      .catch(() => setPlaceErr(true))
      .finally(() => setLocating(false))
  }

  const submit = () => {
    if (missing) return
    saveShopConfig(cfg)
    if (editing) {
      session.shopUpdated()
      onBack()
      return
    }
    if (!adult) return
    acceptTerms()
    void session.activate(false, true)
  }

  return (
    <div className="page">
      {st.error && !editing && (
        <section className="card error-card" role="alert">
          <p>{st.error}</p>
        </section>
      )}
      <section className="card shop-setup">
        <h2>{S.setupTitle}</h2>
        <p className="muted">{S.setupIntro}</p>
        <label className="field">
          <span>{S.name}</span>
          <input value={name} maxLength={MAX_NICK} placeholder={S.namePh} autoComplete="off" onChange={(e) => setName(e.target.value)} />
          {name.length > 0 && !isValidNick(name) && <small className="warn">{S.missing.name}</small>}
        </label>
        <div className="field">
          <span>{S.kind}</span>
          <div className="shop-kinds" role="radiogroup" aria-label={S.kind}>
            {BIZ_KINDS.map((k) => (
              <button key={k} role="radio" aria-checked={kind === k} className={`chip ${kind === k ? 'on' : ''}`} onClick={() => setKind(k)}>
                <BizBadge kind={k} size={20} /> {t.biz.kinds[k]}
              </button>
            ))}
          </div>
        </div>
        <label className="field">
          <span>{S.desc}</span>
          <textarea value={desc} maxLength={MAX_DESCRIPTION} rows={3} placeholder={S.descPh} onChange={(e) => setDesc(e.target.value)} />
        </label>
        <label className="field">
          <span>{S.address}</span>
          <input value={address} maxLength={80} placeholder={S.addressPh} onChange={(e) => setAddress(e.target.value)} />
        </label>
        <label className="field">
          <span>{S.hours}</span>
          <input value={hours} maxLength={80} placeholder={S.hoursPh} onChange={(e) => setHours(e.target.value)} />
        </label>
        <label className="field">
          <span>{S.tags}</span>
          <input value={tags} placeholder={S.tagsPh} onChange={(e) => setTags(e.target.value)} />
        </label>

        <div className="field">
          <span>{S.place}</span>
          <p className="muted small">{locating ? S.placeWait : place ? S.placeSet(acc) : S.placeNone}</p>
          {placeErr && <p className="warn small">{S.placeErr}</p>}
          <button className="pill-btn" disabled={locating} onClick={locate}>
            {place ? S.placeAgain : S.placeBtn}
          </button>
        </div>
        <div className="field">
          <span>{S.radius}</span>
          <RadiusPicker value={radius} onChange={setRadius} />
        </div>

        <label className="field">
          <span>{S.greeting}</span>
          <textarea value={greeting} maxLength={500} rows={3} placeholder={S.greetingPh} onChange={(e) => setGreeting(e.target.value)} />
        </label>
        <label className="field">
          <span>{S.quick}</span>
          <input value={quick} placeholder={S.quickPh} onChange={(e) => setQuick(e.target.value)} />
        </label>

        {!editing && (
          <label className="toggle adult-check">
            <input type="checkbox" checked={adult} onChange={(e) => setAdult(e.target.checked)} />
            <span>
              <b>{t.setup.adult}</b>
            </span>
          </label>
        )}
        {missing && (name || desc) && <p className="muted small">{S.missing[missing]}</p>}
        <div className="actions">
          <button className="ghost" onClick={onBack}>
            {S.back}
          </button>
          <button className="primary" disabled={!!missing || (!editing && !adult)} onClick={submit}>
            {editing ? S.save : S.open}
          </button>
        </div>
      </section>
    </div>
  )
}

/** Invito nella schermata iniziale: usa questo dispositivo come attività. */
export function ShopCard({ onOpen }: { onOpen: () => void }) {
  const S = useI18n().t.shop
  return (
    <section className="card shop-card">
      <h3>{S.cardTitle}</h3>
      <p className="muted small">{S.cardText}</p>
      <button className="pill-btn" onClick={onOpen}>
        {S.cardBtn}
      </button>
    </section>
  )
}

/** Schermo da bancone: stato, QR grande per i clienti, modifica e chiusura. */
export function CounterTab() {
  const st = useSession()
  const { t } = useI18n()
  const S = t.shop
  const cfg = useShopConfig()
  const [editing, setEditing] = useState(false)
  const [printing, setPrinting] = useState(false)
  const url = session.shopLink()
  if (editing) return <ShopSetup editing onBack={() => setEditing(false)} />

  const customers = Object.values(st.convs).filter((c) => c.status === 'active' && !c.group).length
  const people = Object.keys(st.peers).length
  const status = !st.shopReady ? S.statusPreparing : st.status === 'online' ? S.statusOpen : S.statusConnecting

  return (
    <div className="page counter">
      <section className="card counter-head">
        <div className="row">
          <BizBadge kind={cfg.info.kind} size={52} />
          <div className="grow">
            <h2>{cfg.info.name}</h2>
            <p className={`counter-status ${st.shopReady && st.status === 'online' ? 'ok' : ''}`}>{status}</p>
            <p className="muted small">
              {S.customers(customers)} · {S.nearby(people)}
            </p>
          </div>
        </div>
      </section>

      {url && (
        <section className="card counter-qr">
          <h3>{S.qrTitle}</h3>
          <div className="qr-box">
            <Qr text={url} size={280} />
          </div>
          <p className="muted small">{S.qrHint}</p>
          <ShareRow url={url} text={cfg.info.name} />
          <button className="pill-btn print-btn" onClick={() => setPrinting(true)}>
            {S.print}
          </button>
        </section>
      )}

      <p className="muted small counter-hint">{S.keepOpen}</p>
      <div className="actions counter-actions">
        <button className="ghost" onClick={() => setEditing(true)}>
          {S.edit}
        </button>
        <button className="danger" onClick={() => confirm(S.closeConfirm) && void session.closeShop()}>
          {S.close}
        </button>
      </div>
      {printing && url && <ShopPoster url={url} name={cfg.info.name} onClose={() => setPrinting(false)} />}
    </div>
  )
}

/** Locandina A4 con il QR (stessa grafica di quella degli eventi). */
function ShopPoster({ url, name, onClose }: { url: string; name: string; onClose: () => void }) {
  const { t } = useI18n()
  const S = t.shop
  const E = t.event
  return (
    <Sheet title={S.print} onClose={onClose}>
      <div className="qr-box">
        <Qr text={url} size={220} />
      </div>
      <button className="pill-btn print-btn" onClick={() => window.print()}>
        {S.print}
      </button>
      {createPortal(
        <div className="poster" aria-hidden>
          <div className="poster-top">
            <div className="poster-brand">
              <img src="./icon.svg" alt="" width="44" height="44" />
              DuePassiQui
            </div>
            <div className="poster-kicker">{S.posterKicker}</div>
            <h1>{name}</h1>
          </div>
          <div className="poster-qr">
            <div className="poster-scan">{E.posterScan}</div>
            <Qr text={url} size={560} />
          </div>
          <ol className="poster-steps">
            {S.posterSteps.map((s, i) => (
              <li key={i}>
                <b>{i + 1}</b>
                <span>{s}</span>
              </li>
            ))}
          </ol>
          <p className="poster-foot">{E.posterFoot}</p>
        </div>,
        document.body,
      )}
    </Sheet>
  )
}
