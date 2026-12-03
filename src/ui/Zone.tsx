import { useState } from 'react'
import { useI18n } from '../i18n'
import { MAX_GROUP_MEMBERS, MAX_POST, POST_HOURS } from '../lib/config'
import { session } from '../lib/session'
import { Badge, ago, useSession, useTick } from './common'
import { ReportSheet } from './Report'

/** Gruppi aperti annunciati in zona: si entra senza invito. */
export function ZoneGroups({ openChat }: { openChat: (key: string) => void }) {
  const st = useSession()
  const { t } = useI18n()
  const Z = t.zone
  useTick(15000)
  const list = Object.values(st.zoneGroups)
    .filter((z) => z.exp > Date.now() && !st.blocked.includes(z.admin))
    .sort((a, b) => b.count - a.count || b.at - a.at)
  if (!list.length) return null
  return (
    <section>
      <h2 className="section-title">
        {Z.groups} <span className="count">{list.length}</span>
      </h2>
      <p className="muted small section-hint">{Z.groupsHint}</p>
      {list.map((z) => {
        const conv = st.convs[z.gid]
        const full = z.count >= MAX_GROUP_MEMBERS
        return (
          <div key={z.gid} className="card person zone-group">
            <div className="row">
              <Badge pubkey={z.gid} />
              <div className="grow">
                <div className="who">{z.name}</div>
                <p className="muted small">{Z.members(z.count)}</p>
              </div>
              {conv ? (
                <button className="chip" onClick={() => openChat(z.gid)}>
                  {conv.status === 'outgoing' ? t.groups.status.outgoing : Z.open}
                </button>
              ) : (
                <button
                  className="primary"
                  disabled={full}
                  onClick={async () => {
                    await session.joinOpenGroup(z.gid)
                    openChat(z.gid)
                  }}
                >
                  {full ? Z.full : Z.join}
                </button>
              )}
            </div>
          </div>
        )
      })}
    </section>
  )
}

/** Bacheca di zona: messaggi pubblici, anonimi, a scadenza. */
export function Board({ openChat }: { openChat: (key: string) => void }) {
  const st = useSession()
  const { t } = useI18n()
  const Z = t.zone
  useTick(15000)
  const [writing, setWriting] = useState(false)
  const [text, setText] = useState('')
  const [hours, setHours] = useState<number>(3)
  const [busy, setBusy] = useState(false)
  const [reporting, setReporting] = useState<string | null>(null)
  const wait = session.postWait()
  const posts = st.board.filter((p) => p.exp > Date.now() && !st.blocked.includes(p.pubkey))
  const me = session.me

  const publish = async () => {
    setBusy(true)
    const ok = await session.post(text, hours)
    setBusy(false)
    if (ok) {
      setText('')
      setWriting(false)
    }
  }

  return (
    <section className="board">
      <h2 className="section-title">
        {Z.board} <span className="count">{posts.length}</span>
        {!writing && st.cell && (
          <button className="chip push new-group" onClick={() => setWriting(true)}>
            {Z.write}
          </button>
        )}
      </h2>
      {writing && (
        <div className="card board-compose">
          <textarea autoFocus rows={3} maxLength={MAX_POST} placeholder={Z.ph} value={text} onChange={(e) => setText(e.target.value)} />
          <div className="row">
            <span className="field-label">{Z.lasts}</span>
            <div className="timer-row" role="radiogroup" aria-label={Z.lasts}>
              {POST_HOURS.map((h) => (
                <button key={h} role="radio" aria-checked={hours === h} className={`chip ${hours === h ? 'on' : ''}`} onClick={() => setHours(h)}>
                  {t.avail.hours(h)}
                </button>
              ))}
            </div>
          </div>
          <p className="muted small">
            {wait > 0 ? Z.wait(Math.ceil(wait / 60_000)) : `${text.length}/${MAX_POST} · ${Z.boardHint}`}
          </p>
          <div className="actions">
            <button className="ghost" onClick={() => setWriting(false)}>
              {t.common.cancel}
            </button>
            <button className="primary" disabled={!text.trim() || busy || wait > 0} onClick={() => void publish()}>
              {busy ? Z.publishing : Z.publish}
            </button>
          </div>
        </div>
      )}
      {posts.length === 0 ? (
        !writing && <p className="muted small section-hint">{Z.empty}</p>
      ) : (
        posts.map((p) => {
          const mine = p.pubkey === me
          const canReply = !mine && !!st.peers[p.pubkey] && !st.convs[p.pubkey]
          return (
            <div key={p.id} className={`card post ${mine ? 'mine' : ''}`}>
              <div className="post-head">
                <Badge pubkey={p.pubkey} size={22} />
                <b>{mine ? Z.you : p.nick}</b>
                <span className="muted small">· {ago(p.at)}</span>
              </div>
              <p className="post-text">{p.text}</p>
              <div className="post-actions">
                {mine ? (
                  <button className="link" onClick={() => session.deletePost(p.id)}>
                    {Z.del}
                  </button>
                ) : (
                  <>
                    {canReply && (
                      <button
                        className="link"
                        onClick={async () => {
                          await session.requestChat(p.pubkey, `«${p.text.slice(0, 80)}»`)
                          openChat(p.pubkey)
                        }}
                      >
                        {Z.reply}
                      </button>
                    )}
                    {st.convs[p.pubkey]?.status === 'active' && (
                      <button className="link" onClick={() => openChat(p.pubkey)}>
                        {Z.open}
                      </button>
                    )}
                    <button className="link" onClick={() => session.hidePost(p.id)}>
                      {Z.hide}
                    </button>
                    <button className="link" onClick={() => setReporting(p.pubkey)}>
                      {Z.report}
                    </button>
                  </>
                )}
              </div>
            </div>
          )
        })
      )}
      {reporting && <ReportSheet pubkey={reporting} onClose={() => setReporting(null)} />}
    </section>
  )
}
