import { useEffect, useState } from 'react'
import { MAX_DESCRIPTION, MAX_NICK, MAX_TAGS, MIN_NICK } from '../lib/config'
import { isValidNick } from '../lib/protocol'
import { session } from '../lib/session'
import { RadiusPicker, useSession } from './common'
import { LegalLinks } from './Profile'
import { AdBanner } from './site'

export function Setup() {
  const st = useSession()
  const [nick, setNick] = useState(st.profile.nick)
  const [desc, setDesc] = useState(st.profile.description)
  const [tags, setTags] = useState(st.profile.tags.join(', '))
  const [relays, setRelays] = useState(st.extraRelays.join('\n'))

  const tagList = tags.split(',').map((t) => t.trim()).filter(Boolean)

  // Salvataggio mentre scrivi: chiudendo l'app prima di attivarti non si perde nulla.
  useEffect(() => {
    const t = setTimeout(() => {
      session.setProfile({ nick, description: desc, tags: tags.split(',').map((x) => x.trim()).filter(Boolean) })
      session.setExtraRelays(relays.split('\n'))
    }, 400)
    return () => clearTimeout(t)
  }, [nick, desc, tags, relays])

  const start = () => {
    session.setProfile({ nick, description: desc, tags: tagList })
    session.setExtraRelays(relays.split('\n'))
    void session.activate()
  }

  return (
    <div className="page">
      {st.savedChats > 0 && (
        <section className="card highlight">
          <h2>Hai {st.savedChats === 1 ? 'una chat salvata' : `${st.savedChats} chat salvate`}</h2>
          <p className="muted small">
            Le riprendi con la stessa identità di prima: i messaggi arrivati mentre l'app era chiusa vengono
            recuperati.
          </p>
        </section>
      )}
      <section className="card">
        <h2>Come ti presenti</h2>
        <p className="muted">
          Gli altri vedono solo nickname, descrizione e interessi. Niente foto profilo. Non usare il tuo nome vero
          né dati che ti identificano.
        </p>
        <label className="field">
          <span>Nickname</span>
          <input
            value={nick}
            maxLength={MAX_NICK}
            placeholder="Es. Lettrice_errante"
            autoComplete="off"
            onChange={(e) => setNick(e.target.value)}
          />
          {nick.length > 0 && !isValidNick(nick) && <small className="warn">Almeno {MIN_NICK} caratteri.</small>}
        </label>
        <label className="field">
          <span>Descrizione</span>
          <textarea
            value={desc}
            maxLength={MAX_DESCRIPTION}
            rows={4}
            placeholder="Es. Di passaggio in città, mi va un caffè e due chiacchiere su viaggi e fotografia."
            onChange={(e) => setDesc(e.target.value)}
          />
          <small className="muted right">
            {desc.length}/{MAX_DESCRIPTION}
          </small>
        </label>
        <label className="field">
          <span>Interessi (max {MAX_TAGS}, separati da virgola)</span>
          <input
            value={tags}
            placeholder="caffè, corsa, inglese"
            onChange={(e) => setTags(e.target.value)}
          />
        </label>
        {tagList.length > MAX_TAGS && <p className="warn">Verranno usati solo i primi {MAX_TAGS}.</p>}

        <div className="field">
          <span>Distanza</span>
          <RadiusPicker value={st.radius} onChange={(r) => void session.setRadius(r)} />
          <small className="muted">
            Vedi e sei visto entro questa distanza. Con chi ha scelto una distanza minore vale la sua: nessuno ti
            vede da più lontano di quanto hai scelto.
          </small>
        </div>

        <details className="advanced">
          <summary>Avanzate: relay di comunità</summary>
          <p className="muted">
            I relay pubblici vengono scelti in automatico in base alla zona. Qui puoi aggiungere relay tuoi o di
            un gruppo (uno per riga, wss://): verranno usati sempre, insieme a quelli automatici. Per incontrarsi lì,
            anche gli altri devono averli aggiunti.
          </p>
          <textarea rows={3} value={relays} placeholder="wss://relay.esempio.org" onChange={(e) => setRelays(e.target.value)} />
        </details>

        <p className="muted small">
          Nickname, descrizione, interessi e distanza restano salvati su questo dispositivo, anche dopo
          "Disattiva".
        </p>

        {st.error && <p className="error">{st.error}</p>}

        <button className="primary big" disabled={!desc.trim() || !isValidNick(nick)} onClick={start}>
          {st.savedChats > 0 ? 'Riprendi le chat' : 'Rendimi disponibile'}
        </button>
      </section>

      <section className="card info">
        <h3>Cosa succede quando ti attivi</h3>
        <ul>
          <li>Viene creata un'identità temporanea, distrutta quando ti disattivi.</li>
          <li>
            Se chiudi il browser senza disattivarti, le chat restano salvate su questo dispositivo e riaprendo
            l'app riprendi da dove eri. Puoi disattivare il salvataggio nel Profilo.
          </li>
          <li>
            Vedi chi è disponibile entro circa {st.radius} km. Esce solo la tua <b>zona</b> (cella di circa 1 km),
            mai la posizione precisa, e nessuna distanza viene
            mostrata agli altri.
          </li>
          <li>Le chat sono cifrate end-to-end. I relay vedono solo pacchetti cifrati, senza sapere chi parla con chi.</li>
          <li>
            Zona e conversazioni passano da relay diversi: chi vede dove sei non vede con chi parli. I relay vedono
            comunque il tuo indirizzo IP; per nasconderlo usa una VPN o Tor.
          </li>
          <li>
            Posizione precisa e foto si condividono solo dentro una chat, se lo decidi tu. Le foto viaggiano cifrate
            e l'altra persona non vede il tuo IP.
          </li>
          <li>Resti visibile solo finché l'app è aperta.</li>
        </ul>
      </section>
      <LegalLinks />
      <AdBanner />
    </div>
  )
}
