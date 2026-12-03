import { useEffect } from 'react'
import { useI18n } from '../i18n'
import { canPickSpeaker, refreshDevices, unlockDeviceNames, useDevices, type DeviceKind } from '../lib/media'

/**
 * Scelta di microfono, fotocamera e altoparlante. Usata nel Profilo e durante le chiamate:
 * `onPick` decide se cambiare anche le tracce di una chiamata in corso.
 */
export function DevicePicker({ video, onPick }: { video: boolean; onPick: (kind: DeviceKind, id: string | undefined) => void }) {
  const d = useDevices()
  const L = useI18n().t.devices
  useEffect(() => void refreshDevices(), [])

  const select = (kind: DeviceKind, label: string, list: MediaDeviceInfo[]) => (
    <label className="field device-field">
      <span>{label}</span>
      <select value={d.prefs[kind] ?? ''} onChange={(e) => onPick(kind, e.target.value || undefined)}>
        <option value="">{L.default}</option>
        {list.map((x, i) => (
          <option key={x.deviceId} value={x.deviceId}>
            {x.label || L.unnamed(label, i + 1)}
          </option>
        ))}
        {/* Dispositivo salvato ma ora scollegato: resta visibile, si usa il predefinito. */}
        {d.prefs[kind] && !list.some((x) => x.deviceId === d.prefs[kind]) && list.length > 0 && (
          <option value={d.prefs[kind]} disabled>
            {label} —
          </option>
        )}
      </select>
    </label>
  )

  return (
    <div className="devices">
      {select('mic', L.mic, d.mics)}
      {video && select('cam', L.cam, d.cams)}
      {canPickSpeaker() && d.speakers.length > 0 && select('speaker', L.speaker, d.speakers)}
      {!d.labeled && (
        <div className="device-unlock">
          <button type="button" className="ghost" onClick={() => void unlockDeviceNames(video)}>
            {L.unlock}
          </button>
          <span className="muted small">{L.unlockHint}</span>
        </div>
      )}
    </div>
  )
}

/** Foglio sopra la schermata di chiamata. */
export function DeviceSheet({ video, onPick, onClose }: { video: boolean; onPick: (kind: DeviceKind, id: string | undefined) => void; onClose: () => void }) {
  const L = useI18n().t.devices
  return (
    <div className="sheet-backdrop call-sheet-backdrop" onClick={onClose}>
      <div className="sheet group-sheet" onClick={(e) => e.stopPropagation()} role="dialog" aria-label={L.title}>
        <div className="sheet-title">{L.title}</div>
        <DevicePicker video={video} onPick={onPick} />
        {video && <p className="muted small">{L.adaptive}</p>}
        <button className="ghost" onClick={onClose}>
          {L.close}
        </button>
      </div>
    </div>
  )
}
