import { useCallback, useState, useSyncExternalStore } from 'react'
import { canShareScreen, type CallState } from '../lib/calls'
import { session } from '../lib/session'
import { useI18n } from '../i18n'
import { WaitScene } from '../three/WaitScene'
import { Badge, useSession, useTick } from './common'
import { DeviceSheet } from './Devices'
import { applySpeaker, useDevices } from '../lib/media'
import {
  IconFlip, IconHangup, IconMic, IconMicOff, IconPhone, IconScreen, IconSliders, IconVideo, IconVideoOff,
} from './icons'

const calls = session.calls

function useCall() {
  return useSyncExternalStore(calls.subscribe, calls.getState)
}

/**
 * Collega uno stream a un elemento <video>/<audio>. Callback ref: funziona anche quando
 * l'elemento compare dopo lo stream (es. il video remoto appare solo a chiamata attiva).
 */
function useStream<T extends HTMLMediaElement>(stream?: MediaStream, speaker = false) {
  const out = useDevices().prefs.speaker
  return useCallback(
    (el: T | null) => {
      if (!el) return
      if (el.srcObject !== (stream ?? null)) el.srcObject = stream ?? null
      if (speaker) applySpeaker(el) // uscita audio scelta (dove il browser lo consente)
      if (stream) void el.play().catch(() => {})
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [stream, speaker, out],
  )
}

const fmt = (ms: number) => {
  const s = Math.floor(ms / 1000)
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

/** Schermata della chiamata, sopra tutta l'app (anche se la chat non è aperta). */
export function CallScreen() {
  const call = useCall()
  if (!call) return null
  return <CallView call={call} />
}

function CallView({ call }: { call: CallState }) {
  const st = useSession()
  const { t } = useI18n()
  const L = t.call
  useTick(1000)
  const nick = st.convs[call.peer]?.profile.nick ?? '—'
  const remoteVideo = useStream<HTMLVideoElement>(call.remote, true)
  const localVideo = useStream<HTMLVideoElement>(call.local)
  const remoteAudio = useStream<HTMLAudioElement>(call.video ? undefined : call.remote, true)
  const [devices, setDevices] = useState(false)

  // Video dell'altra persona: la fotocamera (videochiamata) o lo schermo che condivide (anche in una chiamata solo voce).
  const hasRemoteVideo = (call.video || !!call.remoteScreen) && !!call.remote?.getVideoTracks().length && call.phase === 'active'
  const status =
    call.phase === 'outgoing'
      ? L.calling
      : call.phase === 'incoming'
        ? call.video
          ? L.incomingVideo
          : L.incomingVoice
        : call.phase === 'connecting'
          ? call.stun
            ? L.connectingStun
            : L.connecting
          : call.phase === 'active'
            ? `${fmt(Date.now() - (call.startedAt ?? Date.now()))} · ${call.stun ? L.viaStun : L.direct}${call.quality === 'low' ? ` · ${L.quality.low}` : ''}`
            : call.phase === 'ended'
              ? L.ended[call.reason as keyof typeof L.ended] ?? L.ended.hangup
              : call.reason === 'media'
                ? L.mediaError
                : call.dir === 'in'
                  ? L.failedCallee
                  : call.stun
                    ? L.failedStun
                    : L.failedDirect

  const ringing = call.phase === 'incoming'
  const live = call.phase !== 'failed' && call.phase !== 'ended'
  const waiting = call.phase === 'outgoing' || call.phase === 'connecting'

  return (
    <div className={`call ${hasRemoteVideo ? 'has-video' : ''}`} role="dialog" aria-label={call.video ? L.video : L.voice}>
      {hasRemoteVideo && (
        // In una chiamata solo voce l'audio lo suona già l'elemento <audio>: il video resta muto.
        <video ref={remoteVideo} className={`call-remote ${call.remoteScreen ? 'screen' : ''}`} autoPlay playsInline muted={!call.video} />
      )}
      {call.screen && live && <div className="call-sharing">{L.sharing}</div>}
      {!call.video && <audio ref={remoteAudio} autoPlay />}

      {call.video && call.local && !call.camOff && call.phase !== 'ended' && call.phase !== 'failed' && (
        <video
          ref={localVideo}
          className={`call-local ${call.facing === 'user' ? 'mirror' : ''} ${hasRemoteVideo ? '' : 'big'}`}
          autoPlay
          playsInline
          muted
        />
      )}

      {live && (
        <button className="call-gear" onClick={() => setDevices(true)} aria-label={t.devices.open} title={t.devices.open}>
          <IconSliders size={22} />
        </button>
      )}
      {devices && live && <DeviceSheet video={call.video} onPick={(k, id) => void calls.setDevice(k, id)} onClose={() => setDevices(false)} />}

      <div className="call-top">
        {/* In attesa di risposta o di collegamento: la scena mostra cosa sta succedendo. */}
        {!hasRemoteVideo && waiting && session.me ? (
          <WaitScene
            className="call-scene"
            mode={call.phase === 'outgoing' ? 'signal' : call.stun ? 'stun' : 'connect'}
            me={session.me}
            peer={call.peer}
          />
        ) : (
          !hasRemoteVideo && (
            <div className={`call-avatar ${ringing ? 'ringing' : ''}`}>
              <Badge pubkey={call.peer} size={120} />
            </div>
          )
        )}
        <div className="call-name">{nick}</div>
        <div className="call-status">
          {status}
          {call.phase === 'active' && call.video && call.quality && call.quality !== 'low' && (
            <span className="call-quality" title={call.kbps ? `${call.kbps} kbit/s` : undefined}>
              {L.quality[call.quality]}
            </span>
          )}
        </div>
      </div>

      <div className="call-bottom">
        {(call.phase === 'incoming' || call.phase === 'outgoing') && (
          <p className="call-note">{call.stun ? L.stunNote : L.directNote}</p>
        )}

        {call.phase === 'incoming' && (
          <div className="call-actions two">
            <button className="call-btn end" onClick={() => calls.decline()} aria-label={L.decline}>
              <IconHangup size={30} />
              <span>{L.decline}</span>
            </button>
            <button className="call-btn answer" onClick={() => void calls.accept()} aria-label={L.accept}>
              {call.video ? <IconVideo size={28} /> : <IconPhone size={28} />}
              <span>{L.accept}</span>
            </button>
          </div>
        )}

        {(call.phase === 'outgoing' || call.phase === 'connecting' || call.phase === 'active') && (
          <div className="call-actions">
            <button className={`call-btn soft ${call.muted ? 'on' : ''}`} onClick={() => calls.toggleMute()} aria-label={L.mute}>
              {call.muted ? <IconMicOff size={26} /> : <IconMic size={26} />}
            </button>
            {call.video && (
              <button className={`call-btn soft ${call.camOff ? 'on' : ''}`} onClick={() => calls.toggleCamera()} aria-label={L.camera}>
                {call.camOff ? <IconVideoOff size={26} /> : <IconVideo size={26} />}
              </button>
            )}
            {call.video && (
              <button className="call-btn soft" onClick={() => void calls.flipCamera()} aria-label={L.flip}>
                <IconFlip size={26} />
              </button>
            )}
            {call.phase === 'active' && canShareScreen() && calls.screenAvailable && (
              <button
                className={`call-btn soft ${call.screen ? 'on' : ''}`}
                onClick={() => void (call.screen ? calls.stopScreen() : calls.startScreen())}
                aria-label={call.screen ? L.screenStop : L.screen}
                title={call.screen ? L.screenStop : L.screen}
              >
                <IconScreen size={26} />
              </button>
            )}
            <button className="call-btn end" onClick={() => calls.hangup()} aria-label={L.hangup}>
              <IconHangup size={30} />
            </button>
          </div>
        )}

        {call.phase === 'failed' && (
          <div className="call-failed">
            {call.dir === 'out' && !call.stun && call.reason !== 'media' && (
              <>
                <button className="primary big call-retry" onClick={() => calls.retryWithStun()}>
                  {L.retryStun}
                </button>
                <p className="call-note">{L.retryStunHint}</p>
              </>
            )}
            <button className="ghost call-close" onClick={() => calls.dismiss()}>
              {L.close}
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
