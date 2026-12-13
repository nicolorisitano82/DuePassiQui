/**
 * Icone al tratto (stile SF Symbols): 24×24, colore dal testo (currentColor).
 * Sostituiscono le emoji per un aspetto più sobrio e coerente tra sistemi.
 */

type P = { size?: number; className?: string; strokeWidth?: number }

const Svg = ({ size = 22, className, strokeWidth = 1.8, children }: P & { children: React.ReactNode }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth={strokeWidth}
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
    aria-hidden
  >
    {children}
  </svg>
)

/** Vicini: onde radar attorno a un punto. */
export const IconNearby = (p: P) => (
  <Svg {...p}>
    <circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none" />
    <path d="M8.5 8.5a5 5 0 0 0 0 7M15.5 8.5a5 5 0 0 1 0 7" />
    <path d="M5.6 5.6a9 9 0 0 0 0 12.8M18.4 5.6a9 9 0 0 1 0 12.8" />
  </Svg>
)

export const IconChat = (p: P) => (
  <Svg {...p}>
    <path d="M20 12a7.5 7.5 0 0 1-11.1 6.6L4.5 20l1.3-3.9A7.5 7.5 0 1 1 20 12Z" />
  </Svg>
)

export const IconPerson = (p: P) => (
  <Svg {...p}>
    <circle cx="12" cy="8.2" r="3.7" />
    <path d="M4.8 20.2c.9-3.6 3.8-5.7 7.2-5.7s6.3 2.1 7.2 5.7" />
  </Svg>
)

export const IconPin = (p: P) => (
  <Svg {...p}>
    <path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11Z" />
    <circle cx="12" cy="10" r="2.3" />
  </Svg>
)

export const IconClip = (p: P) => (
  <Svg {...p}>
    <path d="m21.4 11.1-9.2 9.2a6 6 0 0 1-8.5-8.5l9.2-9.2a4 4 0 0 1 5.7 5.7l-9.2 9.2a2 2 0 0 1-2.8-2.8l8.5-8.5" />
  </Svg>
)

export const IconCamera = (p: P) => (
  <Svg {...p}>
    <path d="M4 8.5A2 2 0 0 1 6 6.5h1.8l1.4-2h5.6l1.4 2H18a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2Z" />
    <circle cx="12" cy="12.6" r="3.4" />
  </Svg>
)

export const IconVideo = (p: P) => (
  <Svg {...p}>
    <rect x="3.5" y="6.5" width="12" height="11" rx="2.4" />
    <path d="m15.5 10.5 5-3v9l-5-3" />
  </Svg>
)

export const IconHome = (p: P) => (
  <Svg {...p}>
    <path d="M4 11.2 12 4.5l8 6.7" />
    <path d="M6.2 9.6V19h11.6V9.6" />
    <path d="M10 19v-4.6h4V19" />
  </Svg>
)

export const IconScreen = (p: P) => (
  <Svg {...p}>
    <rect x="3" y="4.5" width="18" height="12" rx="2.2" />
    <path d="M8.5 20h7M12 16.5V20M9.5 11l2.5-2.5 2.5 2.5M12 8.5v5" />
  </Svg>
)

export const IconSend = (p: P) => (
  <Svg {...p} strokeWidth={2.2}>
    <path d="M12 19V5M6 11l6-6 6 6" />
  </Svg>
)

export const IconBack = (p: P) => (
  <Svg {...p} strokeWidth={2.2}>
    <path d="M15 5l-7 7 7 7" />
  </Svg>
)

export const IconMore = (p: P) => (
  <Svg {...p}>
    <circle cx="5.5" cy="12" r="1.4" fill="currentColor" stroke="none" />
    <circle cx="12" cy="12" r="1.4" fill="currentColor" stroke="none" />
    <circle cx="18.5" cy="12" r="1.4" fill="currentColor" stroke="none" />
  </Svg>
)

/** Contenuti a tempo. */
export const IconFlame = (p: P) => (
  <Svg {...p}>
    <path d="M12 21c3.6 0 6-2.5 6-5.9 0-3.8-2.9-6.2-4.2-9.6-.3-.8-1.3-1-1.8-.3C10.6 7.1 12 9 10.6 10.5c-.8.8-2 .3-2.3-.8-.1-.5-.8-.6-1-.1C6.5 11 6 12.5 6 14.4 6 18.3 8.5 21 12 21Z" />
  </Svg>
)

export const IconLock = (p: P) => (
  <Svg {...p}>
    <rect x="5" y="10.5" width="14" height="9.5" rx="2.4" />
    <path d="M8.2 10.5V8a3.8 3.8 0 0 1 7.6 0v2.5" />
  </Svg>
)

export const IconAlert = (p: P) => (
  <Svg {...p}>
    <path d="M10.3 4.3 2.9 17.2A2 2 0 0 0 4.6 20h14.8a2 2 0 0 0 1.7-2.8L13.7 4.3a2 2 0 0 0-3.4 0Z" />
    <path d="M12 9.5v4.2M12 16.8v.1" />
  </Svg>
)

export const IconCheck = (p: P) => (
  <Svg {...p} strokeWidth={2.2}>
    <path d="M5 12.5 9.5 17 19 7.5" />
  </Svg>
)

export const IconDoubleCheck = (p: P) => (
  <Svg {...p} strokeWidth={2.1}>
    <path d="M2.5 12.5 7 17l9.5-9.5M12 16l1 1 9.5-9.5" />
  </Svg>
)

export const IconClock = (p: P) => (
  <Svg {...p}>
    <circle cx="12" cy="12" r="8" />
    <path d="M12 7.8V12l2.8 1.8" />
  </Svg>
)

/** Marchio: punto con onde, come l'icona dell'app. */
export const Logo = ({ size = 26 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden className="logo-mark">
    <defs>
      <linearGradient id="lg" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stopColor="var(--accent-2)" />
        <stop offset="1" stopColor="var(--accent)" />
      </linearGradient>
    </defs>
    <circle cx="16" cy="16" r="16" fill="url(#lg)" />
    <circle cx="16" cy="16" r="10.5" fill="none" stroke="#fff" strokeOpacity=".35" strokeWidth="1.6" />
    <circle cx="16" cy="16" r="6.2" fill="none" stroke="#fff" strokeOpacity=".6" strokeWidth="1.6" />
    <circle cx="16" cy="16" r="2.6" fill="#fff" />
  </svg>
)

export const IconPhone = (p: P) => (
  <Svg {...p}>
    <path d="M6.6 3.5h2.3l1.6 4.2-2 1.4a12 12 0 0 0 6.4 6.4l1.4-2 4.2 1.6v2.3a2 2 0 0 1-2.1 2A16.5 16.5 0 0 1 4.6 5.6a2 2 0 0 1 2-2.1Z" />
  </Svg>
)

export const IconHangup = (p: P) => (
  <Svg {...p} strokeWidth={2}>
    <path d="M3.2 13.6c4.9-4.4 12.7-4.4 17.6 0l-1.6 2.6-3.6-1.1-.4-2.6a10.4 10.4 0 0 0-6.4 0l-.4 2.6-3.6 1.1Z" fill="currentColor" />
  </Svg>
)

export const IconMic = (p: P) => (
  <Svg {...p}>
    <rect x="9" y="3.5" width="6" height="11" rx="3" />
    <path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v2.5" />
  </Svg>
)

export const IconMicOff = (p: P) => (
  <Svg {...p}>
    <path d="M15 10.5V6.5a3 3 0 0 0-5.6-1.5M9 9v2.5a3 3 0 0 0 4.6 2.5M5.5 11.5a6.5 6.5 0 0 0 10.4 5.2M18.4 13a6.5 6.5 0 0 0 .1-1.5M12 18v2.5M4 4l16 16" />
  </Svg>
)

export const IconVideoOff = (p: P) => (
  <Svg {...p}>
    <path d="M10 6.5h3.1a2.4 2.4 0 0 1 2.4 2.4v3.6M15.5 13.5V15a2.4 2.4 0 0 1-2.4 2.4H5.9A2.4 2.4 0 0 1 3.5 15V8.9c0-.9.5-1.7 1.3-2.1M15.5 10.5l5-3v9l-5-3M3 3l18 18" />
  </Svg>
)

export const IconFlip = (p: P) => (
  <Svg {...p}>
    <path d="M4 8.5A2 2 0 0 1 6 6.5h1.8l1.4-2h5.6l1.4 2H18a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2Z" />
    <path d="M9.2 12.2a3 3 0 0 1 5.2-1.6M14.8 13a3 3 0 0 1-5.2 1.6M14.6 9.4v1.4h-1.4M9.4 16.2v-1.4h1.4" />
  </Svg>
)

/** Gruppo: tre persone. */
export const IconGroup = (p: P) => (
  <Svg {...p}>
    <circle cx="12" cy="8" r="3.2" />
    <path d="M6 19.5c.7-3.1 3.1-5 6-5s5.3 1.9 6 5" />
    <circle cx="5.2" cy="10.2" r="2.3" />
    <circle cx="18.8" cy="10.2" r="2.3" />
    <path d="M1.8 17.5c.4-1.9 1.7-3.1 3.4-3.3M22.2 17.5c-.4-1.9-1.7-3.1-3.4-3.3" />
  </Svg>
)

/** Regolazioni (cursori): scelta dei dispositivi. */
export const IconSliders = (p: P) => (
  <Svg {...p}>
    <path d="M4 7h9M17 7h3M4 17h3M11 17h9" />
    <circle cx="15" cy="7" r="2.2" />
    <circle cx="9" cy="17" r="2.2" />
  </Svg>
)

/** Scintilla: "Disponibile per". */
export const IconSparkle = (p: P) => (
  <Svg {...p}>
    <path d="M12 3.5c.5 3.6 1.9 5.9 5.5 6.5-3.6.6-5 2.9-5.5 6.5-.5-3.6-1.9-5.9-5.5-6.5 3.6-.6 5-2.9 5.5-6.5Z" />
    <path d="M18.5 15.5c.2 1.4.8 2.2 2 2.5-1.2.3-1.8 1.1-2 2.5-.2-1.4-.8-2.2-2-2.5 1.2-.3 1.8-1.1 2-2.5Z" />
  </Svg>
)

/** Dado: roulette. */
export const IconDice = (p: P) => (
  <Svg {...p}>
    <rect x="4" y="4" width="16" height="16" rx="4.2" />
    <circle cx="9" cy="9" r="1.1" fill="currentColor" stroke="none" />
    <circle cx="15" cy="15" r="1.1" fill="currentColor" stroke="none" />
    <circle cx="12" cy="12" r="1.1" fill="currentColor" stroke="none" />
    <circle cx="15" cy="9" r="1.1" fill="currentColor" stroke="none" />
    <circle cx="9" cy="15" r="1.1" fill="currentColor" stroke="none" />
  </Svg>
)

/** Freccia a destra (righe che aprono qualcosa). */
export const IconChevron = (p: P) => (
  <Svg {...p}>
    <path d="m9.5 6 6 6-6 6" />
  </Svg>
)

/** Calendario: "Ci sarò". */
export const IconCalendar = (p: P) => (
  <Svg {...p}>
    <rect x="4" y="5.5" width="16" height="14.5" rx="3.2" />
    <path d="M4 10h16M8.5 3.5v4M15.5 3.5v4" />
  </Svg>
)

/** Fumetto con righe: bacheca. */
export const IconBoard = (p: P) => (
  <Svg {...p}>
    <path d="M5 5.5h14a1.5 1.5 0 0 1 1.5 1.5v9a1.5 1.5 0 0 1-1.5 1.5H10l-4 3v-3H5A1.5 1.5 0 0 1 3.5 16V7A1.5 1.5 0 0 1 5 5.5Z" />
    <path d="M7.5 10h9M7.5 13h6" />
  </Svg>
)

/** Aereo: modalità viaggio. */
export const IconPlane = (p: P) => (
  <Svg {...p}>
    <path d="M10.5 13.5 4 11l-1-1.5 2-.5 5.5 1.5L15 5.5c.8-.8 2.2-1 3-.2.8.8.6 2.2-.2 3L13.5 13l1.5 5.5-.5 2-1.5-1-2.5-6.5Z" />
  </Svg>
)
