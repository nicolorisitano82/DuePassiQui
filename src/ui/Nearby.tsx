import { useState } from 'react'
import type { Conv } from '../lib/session'
import { session } from '../lib/session'
import type { Presence } from '../lib/protocol'
import { Badge, Tags, ago, lastMessage, msgPreview, useSession, useTick } from './common'

const statusLabel: Record<Conv['status'], string> = {
  outgoing: 'In attesa di risposta',
  incoming: 'Vuole parlarti',
  active: 'Chat attiva',
  declined: 'Rifiutata',
  closed: 'Chiusa',
}

type ListProps = { openChat: (pk: string) => void; selected: string | null }

/** Tab "Vicini": persone disponibili in zona con cui non hai ancora una chat. */
export function PeersTab({ openChat }: Pick<ListProps, 'openChat'>) {
  const st = useSession()
  useTick(5000)
  const peers = Object.values(st.peers)
    .filter((p) => !st.convs[p.pubkey])
    .sort((a, b) => b.at - a.at)

  return (
    <div className="page">
      {st.nickClash && st.nickSuffix && (
        <section className="card note">
          <p className="small">
            In zona c'era già qualcuno di nome <b>{st.nickClash}</b>: per questa sessione gli altri ti vedono
            come <b>{session.myNick()}</b>.
          </p>
        </section>
      )}
      {st.geoError && (
        <section className="card highlight">
          <h2>Non sei visibile in zona</h2>
          <p className="muted small">
            {st.geoError} Le chat già aperte continuano a funzionare. Consenti la posizione nelle impostazioni
            del browser e riprova.
          </p>
          <div className="actions">
            <button className="primary" onClick={() => session.retryLocation()}>
              Riprova
            </button>
          </div>
        </section>
      )}
      <section>
        <h2 className="section-title">
          Nella tua zona <span className="count">{peers.length}</span>
        </h2>
        {peers.length === 0 ? (
          <div className="empty">
            <div className="pulse" />
            <p>
              {Object.keys(st.peers).length > 0
                ? 'Tutte le persone in zona sono già nelle tue chat.'
                : `Nessuno disponibile entro circa ${st.radius} km, per ora.`}
            </p>
            <p className="muted small">Gli annunci si aggiornano ogni 20 secondi. Resta con l'app aperta.</p>
          </div>
        ) : (
          peers.map((p) => <PeerCard key={p.pubkey} peer={p} onSent={() => openChat(p.pubkey)} />)
        )}
      </section>
    </div>
  )
}

/** Tab "Chat": richieste in arrivo e conversazioni, la più recente in alto. */
export function ChatsTab({ openChat, selected }: ListProps) {
  const st = useSession()
  useTick(5000)
  const convs = Object.values(st.convs).sort((a, b) => b.updatedAt - a.updatedAt)
  const incoming = convs.filter((c) => c.status === 'incoming')
  const others = convs.filter((c) => c.status !== 'incoming')

  return (
    <div className="page">
      {incoming.length > 0 && (
        <section>
          <h2 className="section-title">
            Richieste <span className="count">{incoming.length}</span>
          </h2>
          {incoming.map((c) => (
            <div key={c.pubkey} className="card person highlight">
              <div className="row">
                <Badge pubkey={c.pubkey} />
                <div className="grow">
                  <div className="who">{c.profile.nick}</div>
                  <p className="desc">{c.profile.description}</p>
                  <Tags tags={c.profile.tags} />
                  {c.messages[0]?.kind === 'text' && <p className="quote">“{c.messages[0].text}”</p>}
                </div>
              </div>
              <div className="actions">
                <button className="ghost" onClick={() => session.decline(c.pubkey)}>
                  Rifiuta
                </button>
                <button
                  className="primary"
                  onClick={async () => {
                    await session.accept(c.pubkey)
                    openChat(c.pubkey)
                  }}
                >
                  Accetta
                </button>
              </div>
            </div>
          ))}
        </section>
      )}

      <section>
        <h2 className="section-title">
          Chat <span className="count">{others.filter((c) => c.status === 'active').length} attive</span>
        </h2>
        {others.length === 0 ? (
          <div className="empty">
            <p>Nessuna chat per ora.</p>
            <p className="muted small">Dalla tab Vicini scrivi a qualcuno: puoi tenere aperte più chat insieme.</p>
          </div>
        ) : (
          others.map((c) => {
            const last = lastMessage(c)
            const showLast = c.status === 'active' && last && last.from !== 'system'
            return (
              <button
                key={c.pubkey}
                className={`card person clickable ${selected === c.pubkey ? 'selected' : ''}`}
                onClick={() => openChat(c.pubkey)}
              >
                <div className="row">
                  <Badge pubkey={c.pubkey} />
                  <div className="grow">
                    <div className="who">
                      {c.profile.nick}
                      {c.unread > 0 && <span className="unread">{c.unread}</span>}
                      <span className="muted small push">{ago(c.updatedAt)}</span>
                    </div>
                    <div className={`small preview ${c.unread ? '' : 'muted'}`}>
                      {showLast ? `${last.from === 'me' ? 'Tu: ' : ''}${msgPreview(last)}` : statusLabel[c.status]}
                    </div>
                  </div>
                </div>
              </button>
            )
          })
        )}
      </section>
    </div>
  )
}

function PeerCard({ peer, onSent }: { peer: Presence; onSent: () => void }) {
  const [open, setOpen] = useState(false)
  const [text, setText] = useState('')
  return (
    <div className="card person">
      <div className="row">
        <Badge pubkey={peer.pubkey} />
        <div className="grow">
          <div className="who">
            {peer.nick} <span className="muted small">· {ago(peer.at)}</span>
          </div>
          <p className="desc">{peer.description}</p>
          <Tags tags={peer.tags} />
        </div>
      </div>
      {open ? (
        <div className="compose-req">
          <input
            autoFocus
            value={text}
            maxLength={300}
            placeholder="Primo messaggio (facoltativo)"
            onChange={(e) => setText(e.target.value)}
          />
          <div className="actions">
            <button className="ghost" onClick={() => setOpen(false)}>
              Annulla
            </button>
            <button
              className="primary"
              onClick={async () => {
                await session.requestChat(peer.pubkey, text)
                onSent()
              }}
            >
              Invia richiesta
            </button>
          </div>
        </div>
      ) : (
        <div className="actions">
          <button className="ghost small" onClick={() => session.block(peer.pubkey)}>
            Nascondi
          </button>
          <button className="primary" onClick={() => setOpen(true)}>
            Vorrei parlarti
          </button>
        </div>
      )}
    </div>
  )
}
