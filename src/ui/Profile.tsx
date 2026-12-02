import { useState } from 'react'
import { MAX_DESCRIPTION, MAX_NICK, MAX_TAGS } from '../lib/config'
import { session } from '../lib/session'
import { RadiusPicker, useSession } from './common'
import { cookiePolicyUrl, openConsentPreferences, privacyPolicyUrl } from '../lib/consent'
import { useSite } from './site'

const host = (u: string) => u.replace('wss://', '')

/** Tab "Profilo": come ti vedono gli altri (modificabile al volo), stato della rete, disattivazione. */
export function ProfileTab() {
  const st = useSession()
  const [nick, setNick] = useState(st.profile.nick)
  const [desc, setDesc] = useState(st.profile.description)
  const [tags, setTags] = useState(st.profile.tags.join(', '))
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)

  const tagList = tags.split(',').map((t) => t.trim()).filter(Boolean)
  const changed =
    nick.trim() !== st.profile.nick ||
    desc.trim() !== st.profile.description ||
    tagList.join(',').toLowerCase() !== st.profile.tags.join(',')

  const save = () => {
    const err = session.updateProfile({ nick, description: desc, tags: tagList })
    setMsg(err ? { ok: false, text: err } : { ok: true, text: 'Aggiornato: chi è in zona vede già il nuovo profilo.' })
  }

  const { net } = st
  return (
    <div className="page">
      <section className="card">
        <h2>Come ti vedono</h2>
        <p className="muted small">Le chat già aperte mantengono il profilo con cui le hai iniziate.</p>
        {st.nickSuffix && (
          <p className="small note-inline">
            In questa sessione gli altri ti vedono come <b>{session.myNick()}</b>: in zona c'era già un altro
            «{st.profile.nick}».
          </p>
        )}
        <label className="field">
          <span>Nickname</span>
          <input value={nick} maxLength={MAX_NICK} autoComplete="off" onChange={(e) => (setNick(e.target.value), setMsg(null))} />
        </label>
        <label className="field">
          <span>Descrizione</span>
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
          <span>Interessi (max {MAX_TAGS})</span>
          <input value={tags} onChange={(e) => (setTags(e.target.value), setMsg(null))} />
        </label>
        {msg && <p className={msg.ok ? 'okmsg' : 'error'}>{msg.text}</p>}
        <div className="actions">
          <button className="primary" disabled={!changed} onClick={save}>
            Aggiorna profilo
          </button>
        </div>
      </section>

      <section className="card">
        <h2>Distanza</h2>
        <RadiusPicker value={st.radius} onChange={(r) => void session.setRadius(r)} />
        <p className="muted small">
          Cambia subito chi vedi e chi ti vede. Con chi ha scelto una distanza minore vale la sua.
        </p>
      </section>

      <section className="card">
        <h2>Stato</h2>
        <dl className="kv">
          <dt>Visibilità</dt>
          <dd>{st.status === 'online' ? `Visibile entro circa ${st.radius} km` : st.geoError ? 'Non visibile: posizione non disponibile' : 'In avvio…'}</dd>
          <dt>Relay funzionanti</dt>
          <dd>
            {net.healthy}/{net.checked}
          </dd>
          <dt>Presenza</dt>
          <dd className="mono">{net.presence.map(host).join(', ') || '—'}</dd>
          <dt>Messaggi</dt>
          <dd className="mono">{net.inbox.map(host).join(', ') || '—'}</dd>
        </dl>
        <p className="muted small">
          Identità temporanea: con "Disattiva" la chiave e le chat salvate vengono cancellate, le chat si chiudono
          e chi è in zona non ti vede più.
        </p>
        <label className="toggle">
          <input type="checkbox" checked={st.remember} onChange={(e) => session.setRemember(e.target.checked)} />
          <span>
            <b>Ricorda le chat su questo dispositivo</b>
            <span className="muted small">
              Chiudendo il browser chat e identità restano salvate e riaprendo riprendi da dove eri. Chi usa
              questo dispositivo può leggerle. Foto, video e contenuti a tempo non vengono salvati.
            </span>
          </span>
        </label>
        <button className="danger-btn" onClick={() => session.deactivate()}>
          Disattiva e chiudi tutte le chat
        </button>
      </section>
      <LegalLinks />
    </div>
  )
}

/** Link a privacy e cookie policy (Iubenda) e riapertura delle preferenze sul consenso. */
export function LegalLinks() {
  const { config } = useSite()
  const iub = config.iubenda
  if (!iub.enabled) return null
  return (
    <nav className="legal" aria-label="Informazioni legali">
      {iub.cookiePolicyId > 0 && (
        <>
          <a href={privacyPolicyUrl(iub.cookiePolicyId)} target="_blank" rel="noopener noreferrer">
            Privacy policy
          </a>
          <a href={cookiePolicyUrl(iub.cookiePolicyId)} target="_blank" rel="noopener noreferrer">
            Cookie policy
          </a>
        </>
      )}
      <button className="link" onClick={openConsentPreferences}>
        Preferenze cookie
      </button>
    </nav>
  )
}
