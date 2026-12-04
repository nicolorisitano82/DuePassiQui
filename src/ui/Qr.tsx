import { useMemo } from 'react'
import qrcode from 'qrcode-generator'

/** QR in SVG (moduli disegnati come un unico tracciato): nitido a ogni dimensione e in stampa. */
export function Qr({ text, size = 220, className }: { text: string; size?: number; className?: string }) {
  const { d, n } = useMemo(() => {
    const q = qrcode(0, 'M')
    q.addData(text)
    q.make()
    const n = q.getModuleCount()
    let d = ''
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (q.isDark(r, c)) d += `M${c + 4} ${r + 4}h1v1h-1z`
    return { d, n: n + 8 }
  }, [text])
  return (
    <svg className={className} width={size} height={size} viewBox={`0 0 ${n} ${n}`} role="img" aria-label="QR" shapeRendering="crispEdges">
      <rect width={n} height={n} fill="#fff" />
      <path d={d} fill="#111" />
    </svg>
  )
}
