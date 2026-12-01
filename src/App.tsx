import { useCallback, useEffect, useState } from 'react'
import { session } from './lib/session'
import { Chat } from './ui/Chat'
import { Nearby } from './ui/Nearby'
import { Setup } from './ui/Setup'
import { useSession } from './ui/common'

export default function App() {
  const st = useSession()
  const [chat, setChat] = useState<string | null>(null)
  const back = useCallback(() => setChat(null), [])
  const on = st.status === 'probing' || st.status === 'locating' || st.status === 'online'

  // Mantiene lo schermo acceso mentre si è disponibili (se supportato).
  useEffect(() => {
    if (!on || !('wakeLock' in navigator)) return
    let lock: WakeLockSentinel | null = null
    const acquire = () => navigator.wakeLock.request('screen').then((l) => (lock = l)).catch(() => {})
    const onVis = () => document.visibilityState === 'visible' && acquire()
    acquire()
    document.addEventListener('visibilitychange', onVis)
    return () => {
      document.removeEventListener('visibilitychange', onVis)
      void lock?.release()
    }
  }, [on])

  useEffect(() => {
    if (!on) setChat(null)
  }, [on])

  if (on && chat) return <Chat pubkey={chat} back={back} />

  return (
    <div className="app">
      <header className="top">
        <div className="brand">
          <span className="logo" />
          Locate
        </div>
        <StatusPill />
        {on && (
          <button className="ghost small" onClick={() => session.deactivate()}>
            Disattiva
          </button>
        )}
      </header>
      {on ? <Nearby openChat={setChat} /> : <Setup />}
    </div>
  )
}

function StatusPill() {
  const st = useSession()
  if (st.status === 'probing') return <span className="pill wait">Verifico i relay…</span>
  if (st.status === 'locating') return <span className="pill wait">Cerco posizione…</span>
  if (st.status === 'online') {
    const { net } = st
    const title = [
      `Zona ${st.cell}`,
      `Relay funzionanti: ${net.healthy}/${net.checked}`,
      `Presenza: ${net.presence.map((u) => u.replace('wss://', '')).join(', ')}`,
      `Ascolto: ${net.listen.map((u) => u.replace('wss://', '')).join(', ')}`,
      `Messaggi: ${net.inbox.map((u) => u.replace('wss://', '')).join(', ')}`,
    ].join('\n')
    return (
      <span className={`pill ${net.presence.length && net.inbox.length ? 'ok' : 'wait'}`} title={title}>
        Disponibile · {net.healthy}/{net.checked} relay
      </span>
    )
  }
  return <span className="pill off">Non visibile</span>
}
