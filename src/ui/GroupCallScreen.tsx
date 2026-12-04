import { useCallback, useState, useSyncExternalStore } from 'react'
import { GROUP_VIDEO_MAX, type GroupCallState } from '../lib/groupCalls'
import { session } from '../lib/session'
import { useI18n } from '../i18n'
import { MeshScene, type MeshPeer } from '../three/MeshScene'
import { Badge, memberNick, useSession, useTick } from './common'
import { IconHangup, IconMic, IconMicOff, IconPhone, IconBack, IconScreen, IconSliders, IconVideo, IconVideoOff } from './icons'
import { canShareScreen } from '../lib/calls'
import { DeviceSheet } from './Devices'
import { applySpeaker, useDevices } from '../lib/media'

const gc = session.groupCalls

export function useGroupCall() {
  return useSyncExternalStore(gc.subscribe, gc.getState)
}

/** Audio di un partecipante: resta suonando anche con la schermata ridotta. */
function PeerAudio({ stream }: { stream: MediaStream }) {
  const out = useDevices().prefs.speaker
  const ref = useCallback(
    (el: HTMLAudioElement | null) => {
      if (!el) return
      if (el.srcObject !== stream) el.srcObject = stream
      applySpeaker(el)
      void el.play().catch(() => {})
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [stream, out],
  )
  return <audio ref={ref} autoPlay />
}

/** Video di un riquadro (senza audio: l'audio suona dagli elementi <audio>). */
function TileVideo({ stream, mirror, className = '' }: { stream: MediaStream; mirror?: boolean; className?: string }) {
  const ref = useCallback(
    (el: HTMLVideoElement | null) => {
      if (!el) return
      if (el.srcObject !== stream) el.srcObject = stream
      void el.play().catch(() => {})
    },
    [stream],
  )
  return <video ref={ref} className={`${mirror ? 'mirror' : ''} ${className}`} autoPlay playsInline muted />
}

const fmt = (ms: number) => {
  const s = Math.floor(ms / 1000)
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

/** Chiamata di gruppo: schermata intera, oppure barra ridotta per tornare alla chat. */
export function GroupCallScreen() {
  const call = useGroupCall()
  if (!call) return null
  return (
    <>
      {Object.entries(call.links).map(([pk, l]) => l.stream && <PeerAudio key={pk} stream={l.stream} />)}
      {call.minimized && call.phase === 'joined' ? <MiniBar call={call} /> : <GroupCallView call={call} />}
    </>
  )
}

function MiniBar({ call }: { call: GroupCallState }) {
  const st = useSession()
  const { t } = useI18n()
  useTick(1000)
  const conv = st.convs[call.gid]
  return (
    <button className="gcall-mini" onClick={() => gc.setMinimized(false)}>
      <span className={`live ${call.speaking.length ? 'talk' : ''}`} />
      <span className="grow">
        <b>{conv?.profile.nick ?? t.gcall.inCall}</b> · {fmt(Date.now() - (call.joinedAt ?? Date.now()))}
      </span>
      <span className="small">{t.gcall.back}</span>
    </button>
  )
}

function GroupCallView({ call }: { call: GroupCallState }) {
  const st = useSession()
  const { t } = useI18n()
  const L = t.gcall
  useTick(1000)
  const [devices, setDevices] = useState(false)
  const conv = st.convs[call.gid]
  const me = session.me
  if (!conv || !me) return null
  const nick = (pk: string) => memberNick(conv, pk)

  const others = call.present
  // Griglia video quando almeno una fotocamera è accesa; altrimenti la scena con le sfere.
  const videoOn = !!call.camOn || others.some((pk) => call.links[pk]?.cam && call.links[pk]?.stream?.getVideoTracks().length)
  const canCam = others.length + 1 <= GROUP_VIDEO_MAX
  // Qualcuno condivide lo schermo: lo si mostra grande, al posto della griglia.
  const sharer = others.find((pk) => call.links[pk]?.screen && call.links[pk]?.stream?.getVideoTracks().length)
  const peers: MeshPeer[] = others.map((pk) => ({ pk, state: call.links[pk]?.state ?? (call.phase === 'joined' ? 'connecting' : 'waiting') }))
  const connected = peers.filter((p) => p.state === 'connected').length
  const failed = peers.some((p) => p.state === 'failed')

  const status =
    call.phase === 'ringing'
      ? L.ringing(nick(call.startedBy))
      : call.phase === 'joining'
        ? L.joining
        : call.phase === 'failed'
          ? L.mediaError
          : !peers.length
            ? L.alone
            : `${L.linked(connected, peers.length)} · ${fmt(Date.now() - (call.joinedAt ?? Date.now()))}`

  return (
    <div className="call gcall" role="dialog" aria-label={L.start}>
      {call.phase !== 'failed' && (
        <button className="call-gear" onClick={() => setDevices(true)} aria-label={t.devices.open} title={t.devices.open}>
          <IconSliders size={22} />
        </button>
      )}
      {devices && <DeviceSheet video={false} onPick={(k, id) => void gc.setDevice(k, id)} onClose={() => setDevices(false)} />}
      {call.screenOn && <div className="call-sharing">{t.call.sharing}</div>}
      <div className="call-top">
        {sharer ? (
          <div className="gcall-stage">
            <TileVideo stream={call.links[sharer]!.stream!} className="screen" />
            <span className="gcall-tile-name">{t.call.screenFrom(nick(sharer))}</span>
          </div>
        ) : videoOn ? (
          <div className={`gcall-grid n${Math.min(others.length + 1, 4)}`}>
            {[me, ...others].map((pk) => {
              const link = call.links[pk]
              const stream = pk === me ? (call.camOn ? call.local : undefined) : link?.cam ? link.stream : undefined
              return (
                <div key={pk} className={`gcall-tile ${call.speaking.includes(pk) ? 'talk' : ''}`}>
                  {stream?.getVideoTracks().length ? <TileVideo stream={stream} mirror={pk === me} /> : <Badge pubkey={pk} size={64} />}
                  <span className="gcall-tile-name">{pk === me ? t.groups.you : nick(pk)}</span>
                </div>
              )
            })}
          </div>
        ) : (
          <MeshScene className="call-scene gcall-scene" me={me} peers={peers} speaking={call.speaking} />
        )}
        <div className="call-name">{conv.profile.nick}</div>
        <div className="call-status">{status}</div>
        <div className="gcall-people">
          {[me, ...others].map((pk) => {
            const state = pk === me ? null : (peers.find((p) => p.pk === pk)?.state ?? 'waiting')
            return (
              <span key={pk} className={`gcall-person ${call.speaking.includes(pk) ? 'talk' : ''} ${state ?? ''}`}>
                <Badge pubkey={pk} size={22} />
                {pk === me ? t.groups.you : nick(pk)}
                {state && state !== 'connected' && <em>{L.state[state]}</em>}
              </span>
            )
          })}
        </div>
      </div>

      <div className="call-bottom">
        {(call.phase === 'ringing' || call.phase === 'joining') && <p className="call-note">{L.note}</p>}
        {call.phase === 'joined' && call.camLimited && <p className="call-note">{L.camOffLimit(GROUP_VIDEO_MAX)}</p>}

        {call.phase === 'ringing' && (
          <div className="call-actions two">
            <button className="call-btn end" onClick={() => gc.dismiss()} aria-label={L.ignore}>
              <IconHangup size={30} />
              <span>{L.ignore}</span>
            </button>
            <button className="call-btn answer" onClick={() => void gc.join(call.gid)} aria-label={L.join}>
              <IconPhone size={28} />
              <span>{L.join}</span>
            </button>
          </div>
        )}

        {call.phase === 'joined' && failed && (
          <div className="call-failed">
            <p className="call-note">{L.someFailed}</p>
            <button className="primary big call-retry" onClick={() => gc.retryWithStun()}>
              {L.retryStun}
            </button>
          </div>
        )}

        {(call.phase === 'joined' || call.phase === 'joining') && (
          <div className="call-actions">
            <button className={`call-btn soft ${call.muted ? 'on' : ''}`} onClick={() => gc.toggleMute()} aria-label={t.call.mute}>
              {call.muted ? <IconMicOff size={26} /> : <IconMic size={26} />}
            </button>
            <button
              className={`call-btn soft ${call.camOn ? '' : 'on'}`}
              onClick={() => void gc.setCamera(!call.camOn)}
              disabled={call.phase !== 'joined' || (!call.camOn && !canCam)}
              aria-label={L.camera}
              title={!call.camOn && !canCam ? L.camLimit(GROUP_VIDEO_MAX) : L.camera}
            >
              {call.camOn ? <IconVideo size={26} /> : <IconVideoOff size={26} />}
            </button>
            {canShareScreen() && (
              <button
                className={`call-btn soft ${call.screenOn ? 'on' : ''}`}
                onClick={() => void gc.setScreen(!call.screenOn)}
                disabled={call.phase !== 'joined' || (!call.screenOn && !canCam)}
                aria-label={call.screenOn ? t.call.screenStop : t.call.screen}
                title={!call.screenOn && !canCam ? L.camLimit(GROUP_VIDEO_MAX) : call.screenOn ? t.call.screenStop : t.call.screen}
              >
                <IconScreen size={26} />
              </button>
            )}
            <button className="call-btn soft" onClick={() => gc.setMinimized(true)} aria-label={L.minimize} title={L.minimize}>
              <IconBack size={26} />
            </button>
            <button className="call-btn end" onClick={() => gc.leave()} aria-label={L.leave}>
              <IconHangup size={30} />
            </button>
          </div>
        )}

        {call.phase === 'failed' && (
          <div className="call-failed">
            <button className="ghost call-close" onClick={() => gc.dismiss()}>
              {L.close}
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
