import { useEffect, useState } from 'react'
import { MAX_DESCRIPTION, MAX_NICK, MAX_TAGS, MIN_NICK } from '../lib/config'
import { isValidNick } from '../lib/protocol'
import { session } from '../lib/session'
import { useI18n } from '../i18n'
import { LangPicker, RadiusPicker, useSession } from './common'
import { LegalLinks } from './Profile'
import { AdBanner } from './site'
import { acceptTerms, termsAccepted } from '../lib/terms'
import { openTour } from './Tour'
import { ShopCard, ShopSetup } from './Shop'
import { VaultSettings } from './Vault'

export function Setup() {
  const st = useSession()
  const { t } = useI18n()
  const L = t.setup
  const [nick, setNick] = useState(st.profile.nick)
  const [desc, setDesc] = useState(st.profile.description)
  const [tags, setTags] = useState(st.profile.tags.join(', '))
  const [relays, setRelays] = useState(st.extraRelays.join('\n'))
  const [adult, setAdult] = useState(termsAccepted())
  const [shop, setShop] = useState(false)

  const tagList = tags.split(',').map((x) => x.trim()).filter(Boolean)

  // Salvataggio mentre scrivi: chiudendo l'app prima di attivarti non si perde nulla.
  useEffect(() => {
    const timer = setTimeout(() => {
      session.setProfile({ nick, description: desc, tags: tags.split(',').map((x) => x.trim()).filter(Boolean) })
      session.setExtraRelays(relays.split('\n'))
    }, 400)
    return () => clearTimeout(timer)
  }, [nick, desc, tags, relays])

  const start = () => {
    if (!adult) return
    acceptTerms()
    session.setProfile({ nick, description: desc, tags: tagList })
    session.setExtraRelays(relays.split('\n'))
    void session.activate()
  }

  if (shop) return <ShopSetup onBack={() => (setShop(false), session.clearError())} />

  return (
    <div className="page">
      {/* Errore dell'attivazione in cima: dopo il tocco la pagina riparte dall'alto. */}
      {st.error && (
        <section className="card error-card" role="alert">
          <p>{st.error}</p>
          {(st.errorKind === 'otherTab' || st.errorKind === 'movedTab') && (
            <div className="actions">
              <button className="primary small" onClick={() => void session.activate(true, st.mode === 'shop')}>
                {t.err.useHere}
              </button>
            </div>
          )}
        </section>
      )}
      {st.savedChats > 0 && (
        <section className="card highlight">
          <h2>{L.savedChats(st.savedChats)}</h2>
          <p className="muted small">{L.savedChatsHint}</p>
        </section>
      )}
      <section className="card">
        <h2>{L.title}</h2>
        <p className="muted">{L.intro}</p>
        <label className="field">
          <span>{L.nick}</span>
          <input
            value={nick}
            maxLength={MAX_NICK}
            placeholder={L.nickPh}
            autoComplete="off"
            onChange={(e) => setNick(e.target.value)}
          />
          {nick.length > 0 && !isValidNick(nick) && <small className="warn">{L.nickMin(MIN_NICK)}</small>}
        </label>
        <label className="field">
          <span>{L.desc}</span>
          <textarea
            value={desc}
            maxLength={MAX_DESCRIPTION}
            rows={4}
            placeholder={L.descPh}
            onChange={(e) => setDesc(e.target.value)}
          />
          <small className="muted right">
            {desc.length}/{MAX_DESCRIPTION}
          </small>
        </label>
        <label className="field">
          <span>{L.tags(MAX_TAGS)}</span>
          <input value={tags} placeholder={L.tagsPh} onChange={(e) => setTags(e.target.value)} />
        </label>
        {tagList.length > MAX_TAGS && <p className="warn">{L.tagsTooMany(MAX_TAGS)}</p>}

        <div className="field">
          <span>{t.common.distance}</span>
          <RadiusPicker value={st.radius} onChange={(r) => void session.setRadius(r)} />
          <small className="muted">{L.distanceHint}</small>
        </div>

        <details className="advanced">
          <summary>{L.advanced}</summary>
          <p className="muted">{L.advancedHint}</p>
          <textarea rows={3} value={relays} placeholder={L.relayPh} onChange={(e) => setRelays(e.target.value)} />
        </details>

        <p className="muted small">{L.remembered}</p>

        <div className="rules-box">
          <div className="field-label">{L.rulesTitle}</div>
          <ul>
            {L.rules.map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
          <a href={L.rulesUrl} target="_blank" rel="noopener" className="link">
            {L.rulesLink}
          </a>
        </div>
        <label className="toggle adult-check">
          <input type="checkbox" checked={adult} onChange={(e) => setAdult(e.target.checked)} />
          <span>
            <b>{L.adult}</b>
          </span>
        </label>

        <button className="primary big" disabled={!desc.trim() || !isValidNick(nick) || !adult} onClick={start}>
          {st.savedChats > 0 ? L.resume : L.start}
        </button>
      </section>

      <section className="card info">
        <h3>{L.howTitle}</h3>
        <ul>
          <li>{L.how1}</li>
          <li>{L.how2}</li>
          <li>{L.how3(st.radius)}</li>
          <li>{L.how4}</li>
          <li>{L.how5}</li>
          <li>{L.how6}</li>
          <li>{L.how7}</li>
        </ul>
        <button className="pill-btn tour-again" onClick={openTour}>
          {t.tour.again}
        </button>
      </section>

      <section className="card">
        <VaultSettings />
      </section>

      <ShopCard onOpen={() => setShop(true)} />

      <div className="lang-row">
        <LangPicker />
      </div>
      <LegalLinks />
      <AdBanner />
    </div>
  )
}
