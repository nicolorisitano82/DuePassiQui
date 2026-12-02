import { useEffect, useRef } from 'react'
import {
  AdditiveBlending, BufferGeometry, CanvasTexture, Color, IcosahedronGeometry, Line, LineBasicMaterial, Mesh,
  PerspectiveCamera, QuadraticBezierCurve3, Scene, Sprite, SpriteMaterial, Vector3, WebGLRenderer,
} from 'three'
import { createOrbMaterial, orbParams, prefersReducedMotion } from './orbMaterial'

/**
 * Cosa succede mentre si aspetta, mostrato invece che detto:
 *
 *  - "signal": in attesa di risposta. Tu e l'altra persona siete due orb lontani; pacchetti
 *    cifrati partono da te, passano dai relay (nodi in alto) e arrivano a lei.
 *  - "connect": collegamento diretto. I relay si spengono, tra i due orb si forma una linea e
 *    impulsi vanno e vengono (i controlli di connessione): audio e video passeranno da lì.
 *  - "stun": come "connect", ma prima entrambi interrogano un piccolo nodo STUN in basso
 *    per scoprire il proprio indirizzo pubblico.
 *
 * Un solo contesto WebGL, attivo solo finché la scena è sullo schermo.
 */

export type WaitMode = 'signal' | 'connect' | 'stun'

type Props = { mode: WaitMode; me: string; peer: string; tone?: 'dark' | 'light'; className?: string }

function glowTexture() {
  const c = document.createElement('canvas')
  c.width = c.height = 64
  const g = c.getContext('2d')!
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32)
  grad.addColorStop(0, 'rgba(255,255,255,1)')
  grad.addColorStop(0.25, 'rgba(255,255,255,0.75)')
  grad.addColorStop(1, 'rgba(255,255,255,0)')
  g.fillStyle = grad
  g.fillRect(0, 0, 64, 64)
  return new CanvasTexture(c)
}

const ease = (t: number) => t * t * (3 - 2 * t)

export function WaitScene({ mode, me, peer, tone = 'dark', className = '' }: Props) {
  const host = useRef<HTMLDivElement>(null)
  const modeRef = useRef(mode)
  modeRef.current = mode

  useEffect(() => {
    const el = host.current
    if (!el) return
    let renderer: WebGLRenderer
    try {
      renderer = new WebGLRenderer({ alpha: true, antialias: true, powerPreference: 'low-power' })
    } catch {
      return // senza WebGL resta lo stato testuale
    }
    renderer.setPixelRatio(Math.min(2, devicePixelRatio || 1))
    renderer.setClearColor(0x000000, 0)
    el.appendChild(renderer.domElement)

    const scene = new Scene()
    const camera = new PerspectiveCamera(34, 1, 0.1, 50)
    camera.position.set(0, 0, 10)

    const ink = new Color(tone === 'dark' ? '#ffffff' : '#e0563f')
    const tex = glowTexture()

    // Le due persone: gli stessi orb degli avatar.
    const orbGeo = new IcosahedronGeometry(1, 20)
    const meMat = createOrbMaterial(orbParams(me))
    const peerMat = createOrbMaterial(orbParams(peer))
    const meOrb = new Mesh(orbGeo, meMat)
    const peerOrb = new Mesh(orbGeo, peerMat)
    const A = new Vector3(-2.7, -0.9, 0)
    const B = new Vector3(2.7, 0.9, 0)
    meOrb.position.copy(A)
    peerOrb.position.copy(B)
    meOrb.scale.setScalar(0.72)
    peerOrb.scale.setScalar(0.72)
    scene.add(meOrb, peerOrb)

    const sprite = (size: number, opacity = 1) => {
      const s = new Sprite(new SpriteMaterial({ map: tex, color: ink, transparent: true, opacity, blending: AdditiveBlending, depthWrite: false }))
      s.scale.setScalar(size)
      scene.add(s)
      return s
    }
    const line = (pts: Vector3[], opacity: number) => {
      const l = new Line(new BufferGeometry().setFromPoints(pts), new LineBasicMaterial({ color: ink, transparent: true, opacity }))
      scene.add(l)
      return l
    }

    // Relay: nodi in alto, collegati con curve tenui.
    const relayPos = [new Vector3(-1.4, 2.0, 0), new Vector3(0, 2.45, 0), new Vector3(1.4, 2.0, 0)]
    const relays = relayPos.map((p) => {
      const s = sprite(0.55, 0.8)
      s.position.copy(p)
      return s
    })
    const curves = relayPos.map((p) => new QuadraticBezierCurve3(A, p.clone().multiplyScalar(1.15), B))
    const relayLines = curves.map((c) => line(c.getPoints(40), 0.12))

    // Collegamento diretto.
    const direct = line([A, B], 0)

    // STUN: un nodo in basso.
    const stunPos = new Vector3(0, -2.2, 0)
    const stunNode = sprite(0.5, 0)
    stunNode.position.copy(stunPos)
    const stunLines = [line([A, stunPos], 0), line([B, stunPos], 0)]

    // Pacchetti in viaggio.
    type Packet = { s: Sprite; t: number; dur: number; kind: 'relay' | 'ab' | 'ba' | 'stunA' | 'stunB'; idx: number }
    const pool: Packet[] = Array.from({ length: 18 }, () => ({ s: sprite(0.32, 0), t: 1, dur: 1, kind: 'ab' as const, idx: 0 }))
    let spawnAt = 0
    let relayIdx = 0
    let flip = false

    const spawn = (kind: Packet['kind'], dur: number, idx = 0) => {
      const p = pool.find((x) => x.t >= 1)
      if (!p) return
      Object.assign(p, { kind, dur, idx, t: 0 })
    }

    const place = (p: Packet) => {
      const k = ease(Math.min(1, p.t))
      if (p.kind === 'relay') p.s.position.copy(curves[p.idx].getPoint(k))
      else if (p.kind === 'ab') p.s.position.lerpVectors(A, B, k)
      else if (p.kind === 'ba') p.s.position.lerpVectors(B, A, k)
      else {
        const from = p.kind === 'stunA' ? A : B
        // andata e ritorno: interroga lo STUN e torna con il proprio indirizzo
        const k2 = k < 0.5 ? k * 2 : (1 - k) * 2
        p.s.position.lerpVectors(from, stunPos, k2)
      }
      ;(p.s.material as SpriteMaterial).opacity = Math.sin(Math.PI * Math.min(1, p.t)) * 0.95
    }

    // Opacità che inseguono il valore desiderato (transizioni morbide tra le modalità).
    const chase = (cur: number, target: number, dt: number) => cur + (target - cur) * Math.min(1, dt * 3)
    let relayVis = 1
    let directVis = 0
    let stunVis = 0
    let modeSince = performance.now()
    let lastMode = modeRef.current

    const resize = () => {
      const w = el.clientWidth || 300
      const h = el.clientHeight || 200
      renderer.setSize(w, h)
      camera.aspect = w / h
      // Inquadra sempre tutta la scena, anche su schermi stretti.
      const needW = 7.6
      const needH = 6.2
      const fov = 34 * (Math.PI / 180)
      const distH = needH / (2 * Math.tan(fov / 2))
      const distW = needW / (2 * Math.tan(fov / 2) * camera.aspect)
      camera.position.z = Math.max(distH, distW)
      camera.updateProjectionMatrix()
    }
    const ro = new ResizeObserver(resize)
    ro.observe(el)
    resize()

    const still = prefersReducedMotion()
    let raf = 0
    let last = performance.now()
    const t0 = last

    const frame = (now: number) => {
      raf = requestAnimationFrame(frame)
      if (document.hidden) return
      const dt = Math.min(0.05, (now - last) / 1000)
      last = now
      const m = modeRef.current
      if (m !== lastMode) {
        lastMode = m
        modeSince = now
      }
      const inMode = (now - modeSince) / 1000

      // Obiettivi visivi per modalità.
      relayVis = chase(relayVis, m === 'signal' ? 1 : 0.15, dt)
      stunVis = chase(stunVis, m === 'stun' && inMode < 3.2 ? 1 : m === 'stun' ? 0.35 : 0, dt)
      directVis = chase(directVis, m === 'signal' ? 0 : m === 'stun' && inMode < 1.6 ? 0.15 : 0.55, dt)
      relays.forEach((r) => ((r.material as SpriteMaterial).opacity = 0.85 * relayVis))
      relayLines.forEach((l) => ((l.material as LineBasicMaterial).opacity = 0.14 * relayVis))
      ;(direct.material as LineBasicMaterial).opacity = directVis
      ;(stunNode.material as SpriteMaterial).opacity = 0.9 * stunVis
      stunLines.forEach((l) => ((l.material as LineBasicMaterial).opacity = 0.18 * stunVis))

      // Nuovi pacchetti.
      if (now >= spawnAt) {
        if (m === 'signal') {
          spawn('relay', 1.7, relayIdx++ % 3)
          spawnAt = now + 520
        } else if (m === 'stun' && inMode < 2.6) {
          spawn(flip ? 'stunA' : 'stunB', 1.1)
          flip = !flip
          spawnAt = now + 320
        } else {
          spawn(flip ? 'ab' : 'ba', 0.9)
          flip = !flip
          spawnAt = now + 260
        }
      }
      for (const p of pool) {
        if (p.t >= 1) {
          ;(p.s.material as SpriteMaterial).opacity = 0
          continue
        }
        p.t += dt / p.dur
        place(p)
      }

      // Gli orb respirano; nel collegamento diretto si avvicinano un poco.
      const time = (now - t0) / 1000
      meMat.uniforms.uTime.value = time
      peerMat.uniforms.uTime.value = time + 7
      const pull = m === 'signal' ? 0 : 0.12
      meOrb.position.lerp(new Vector3(A.x * (1 - pull), A.y * (1 - pull), 0), dt * 2)
      peerOrb.position.lerp(new Vector3(B.x * (1 - pull), B.y * (1 - pull), 0), dt * 2)
      const glow = m === 'signal' ? 0 : 0.25 + 0.15 * Math.sin(time * 3)
      meMat.uniforms.uGlow.value = glow
      peerMat.uniforms.uGlow.value = glow

      renderer.render(scene, camera)
      if (still) cancelAnimationFrame(raf) // "riduci movimento": un solo fotogramma
    }
    raf = requestAnimationFrame(frame)

    return () => {
      cancelAnimationFrame(raf)
      ro.disconnect()
      renderer.dispose()
      orbGeo.dispose()
      meMat.dispose()
      peerMat.dispose()
      tex.dispose()
      scene.traverse((o) => {
        const any = o as unknown as { geometry?: BufferGeometry; material?: { dispose(): void } }
        if (o !== meOrb && o !== peerOrb) {
          any.geometry?.dispose()
          any.material?.dispose()
        }
      })
      renderer.domElement.remove()
    }
  }, [me, peer, tone])

  return <div ref={host} className={`wait-scene ${className}`} aria-hidden />
}
