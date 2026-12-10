import { useState } from 'react'
import { MAX_DESCRIPTION, MAX_NICK, MAX_TAGS, SOURCE_URL } from '../lib/config'
import { session } from '../lib/session'
import { useI18n } from '../i18n'
import { LangPicker, RadiusPicker, useSession } from './common'
import { cookiePolicyUrl, openConsentPreferences, privacyPolicyUrl } from '../lib/consent'
import { useSite } from './site'
import { setNotifications, setNotifyText, useNotify } from '../lib/notify'
import { setDevicePref } from '../lib/media'
import { DevicePicker } from './Devices'
import { TrustSettings } from './Trust'
import { ConstellationCard } from './Constellation'
import { openTour } from './Tour'
import { AppLockSettings } from './Lock'
import { VaultSettings } from './Vault'
import { setShowOnline, useShowOnline } from '../lib/online'

const host = (u: string) => u.replace('wss://', '')

/** Tab "Profilo": come ti vedono gli altri (modificabile al volo), lingua, stato della rete, disattivazione. */
export function ProfileTab() {
  const st = useSession()
  const showOn = useShowOnline()
  const { t } = useI18n()
  const L = t.profile
  const [nick, setNick] = useState(st.profile.nick)
  const [desc, setDesc] = useState(st.profile.description)
  const [tags, setTags] = useState(st.profile.tags.join(', '))
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)

  const tagList = tags.split(',').map((x) => x.trim()).filter(Boolean)
  const changed =
    nick.trim() !== st.profile.nick ||
    desc.trim() !== st.profile.description ||
    tagList.join(',').toLowerCase() !== st.profile.tags.join(',')

  const save = () => {
    const err = session.updateProfile({ nick, description: desc, tags: tagList })
    setMsg(err ? { ok: false, text: err } : { ok: true, text: L.updated })
  }

  const { net } = st
  return (
    <div className="page">
      <section className="card">
        <h2>{L.title}</h2>
        <p className="muted small">{L.keepProfile}</p>
        {st.nickSuffix && <p className="small note-inline">{L.sessionNick(session.myNick(), st.profile.nick)}</p>}
        <label className="field">
          <span>{t.setup.nick}</span>
          <input value={nick} maxLength={MAX_NICK} autoComplete="off" onChange={(e) => (setNick(e.target.value), setMsg(null))} />
        </label>
        <label className="field">
          <span>{t.setup.desc}</span>
          <textarea
            value={desc}
            maxLength={MAX_DESCRIPTION}
            rows={3}
            onChange={(e) => (setDesc(e.target.value), setMsg(null))}
          />
          <small className="muted right">
            {desc.length}/{MAX_DESCRIPTION}
          </small>
        </label>
        <label className="field">
          <span>{L.tags(MAX_TAGS)}</span>
          <input value={tags} onChange={(e) => (setTags(e.target.value), setMsg(null))} />
        </label>
        {msg && <p className={msg.ok ? 'okmsg' : 'error'}>{msg.text}</p>}
        <div className="actions">
          <button className="primary" disabled={!changed} onClick={save}>
            {L.update}
          </button>
        </div>
      </section>

      <section className="card">
        <h2>{t.common.distance}</h2>
        <RadiusPicker value={st.radius} onChange={(r) => void session.setRadius(r)} />
        <p className="muted small">{L.distanceHint}</p>
      </section>

      <NotifySettings />

      <ConstellationCard />

      <TrustSettings />

      <section className="card">
        <h2>{t.devices.title}</h2>
        <DevicePicker video onPick={setDevicePref} />
        <p className="muted small">{t.devices.hint}</p>
        <p className="muted small">{t.devices.adaptive}</p>
      </section>

      <section className="card">
        <h2>{t.lang.label}</h2>
        <LangPicker />
      </section>

      <section className="card">
        <h2>{L.status}</h2>
        <dl className="kv">
          <dt>{L.visibility}</dt>
          <dd>
            {st.status === 'online' ? L.visibleWithin(st.radius) : st.geoError ? L.notVisibleGeo : L.starting}
          </dd>
          <dt>{L.healthy}</dt>
          <dd>
            {net.healthy}/{net.checked}
          </dd>
          <dt>{L.presence}</dt>
          <dd className="mono">{net.presence.map(host).join(', ') || '—'}</dd>
          <dt>{L.inbox}</dt>
          <dd className="mono">{net.inbox.map(host).join(', ') || '—'}</dd>
        </dl>
        <p className="muted small">{L.identity}</p>
        <label className="toggle">
          <input type="checkbox" checked={st.remember} onChange={(e) => session.setRemember(e.target.checked)} />
          <span>
            <b>{L.remember}</b>
            <span className="muted small">{L.rememberHint}</span>
          </span>
        </label>
        <label className="toggle">
          <input type="checkbox" checked={showOn} onChange={(e) => setShowOnline(e.target.checked)} />
          <span>
            <b>{t.chat.onlineShow}</b>
            <span className="muted small">{t.chat.onlineHint}</span>
          </span>
        </label>
        <AppLockSettings />
        <VaultSettings />
        <button className="danger-btn" onClick={() => session.deactivate()}>
          {L.deactivate}
        </button>
      </section>
      <button className="pill-btn tour-again" onClick={openTour}>
        {t.tour.again}
      </button>
      <LegalLinks />
    </div>
  )
}

/** Link a privacy e cookie policy (Iubenda) e riapertura delle preferenze sul consenso. */
export function LegalLinks() {
  const { config } = useSite()
  const { t } = useI18n()
  const iub = config.iubenda
  return (
    <nav className="legal" aria-label={t.legal.aria}>
      <a href={t.legal.guideUrl} target="_blank" rel="noopener">
        {t.legal.guide}
      </a>
      <a href={t.legal.rulesUrl} target="_blank" rel="noopener">
        {t.legal.rules}
      </a>
      <a href={SOURCE_URL} target="_blank" rel="noopener noreferrer">
        {t.legal.source}
      </a>
      {iub.enabled && iub.cookiePolicyId > 0 && (
        <>
          <a href={privacyPolicyUrl(iub.cookiePolicyId)} target="_blank" rel="noopener noreferrer">
            {t.legal.privacy}
          </a>
          <a href={cookiePolicyUrl(iub.cookiePolicyId)} target="_blank" rel="noopener noreferrer">
            {t.legal.cookie}
          </a>
        </>
      )}
      {iub.enabled && (
        <button className="link" onClick={openConsentPreferences}>
          {t.legal.prefs}
        </button>
      )}
    </nav>
  )
}

/** Notifiche locali: attivazione (con permesso del browser) e anteprima del testo. */
function NotifySettings() {
  const n = useNotify()
  const L = useI18n().t.notify
  return (
    <section className="card">
      <h2>{L.title}</h2>
      {n.permission === 'unsupported' ? (
        <p className="muted small">{L.unsupported}</p>
      ) : (
        <>
          <label className="toggle">
            <input
              type="checkbox"
              checked={n.on && n.permission === 'granted'}
              disabled={n.permission === 'denied'}
              onChange={(e) => void setNotifications(e.target.checked)}
            />
            <span>
              <b>{L.enable}</b>
              <span className="muted small">{n.permission === 'denied' ? L.denied : L.hint}</span>
            </span>
          </label>
          {n.on && n.permission === 'granted' && (
            <label className="toggle">
              <input type="checkbox" checked={n.text} onChange={(e) => setNotifyText(e.target.checked)} />
              <span>
                <b>{L.text}</b>
                <span className="muted small">{L.textHint}</span>
              </span>
            </label>
          )}
        </>
      )}
    </section>
  )
}
