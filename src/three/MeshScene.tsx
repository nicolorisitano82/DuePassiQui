import { useEffect, useRef } from 'react'
import {
  AdditiveBlending, BufferGeometry, CanvasTexture, Color, IcosahedronGeometry, Line, LineBasicMaterial, Mesh,
  PerspectiveCamera, Scene, ShaderMaterial, Sprite, SpriteMaterial, Vector3, WebGLRenderer,
} from 'three'
import { createOrbMaterial, orbParams, prefersReducedMotion } from './orbMaterial'

/**
 * Chiamata di gruppo vista dall'alto: una sfera per persona, disposte in cerchio, e una linea
 * per ogni collegamento diretto (maglia completa, nessun server al centro).
 *
 *  - collegamento in corso: linea tenue e pacchetti che vanno e vengono (i controlli ICE);
 *  - collegato: linea piena, con un impulso ogni tanto;
 *  - non riuscito: linea quasi spenta.
 * Chi parla "respira" più forte e si illumina. I collegamenti tra gli altri non li conosco
 * (ognuno sa solo i propri): sono disegnati sottili, come ipotesi.
 */

export type MeshPeer = { pk: string; state: 'connecting' | 'connected' | 'failed' | 'waiting' }

type Props = { me: string; peers: MeshPeer[]; speaking: string[]; tone?: 'dark' | 'light'; className?: string }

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

const R = 2.3 // raggio del cerchio

export function MeshScene({ me, peers, speaking, tone = 'dark', className = '' }: Props) {
  const host = useRef<HTMLDivElement>(null)
  const live = useRef({ peers, speaking })
  live.current = { peers, speaking }
  const ids = [me, ...peers.map((p) => p.pk)].join(',')

  useEffect(() => {
    const el = host.current
    if (!el) return
    let renderer: WebGLRenderer
    try {
      renderer = new WebGLRenderer({ alpha: true, antialias: true, powerPreference: 'low-power' })
    } catch {
      return
    }
    renderer.setPixelRatio(Math.min(2, devicePixelRatio || 1))
    renderer.setClearColor(0x000000, 0)
    el.appendChild(renderer.domElement)

    const scene = new Scene()
    const camera = new PerspectiveCamera(34, 1, 0.1, 50)
    const ink = new Color(tone === 'dark' ? '#ffffff' : '#e0563f')
    const tex = glowTexture()
    const keys = ids.split(',')
    const n = keys.length
    // Io in basso, gli altri in senso orario.
    const pos = keys.map((_, i) => {
      const a = -Math.PI / 2 + (i * 2 * Math.PI) / Math.max(n, 2)
      return new Vector3(Math.cos(a) * R, Math.sin(a) * R, 0)
    })
    const size = n <= 3 ? 0.62 : n <= 5 ? 0.52 : 0.42

    const geo = new IcosahedronGeometry(1, 16)
    const orbs = keys.map((pk, i) => {
      const mat = createOrbMaterial(orbParams(pk))
      const m = new Mesh(geo, mat)
      m.position.copy(pos[i])
      m.scale.setScalar(size)
      scene.add(m)
      return { pk, mesh: m, mat, glow: 0, amp: orbParams(pk).amp }
    })

    // Collegamenti: i miei (con stato) e quelli tra gli altri (sottili, solo indicativi).
    const lines: { a: number; b: number; line: Line; mine: boolean }[] = []
    for (let a = 0; a < n; a++) {
      for (let b = a + 1; b < n; b++) {
        const l = new Line(
          new BufferGeometry().setFromPoints([pos[a], pos[b]]),
          new LineBasicMaterial({ color: ink, transparent: true, opacity: 0 }),
        )
        scene.add(l)
        lines.push({ a, b, line: l, mine: a === 0 })
      }
    }

    // Pacchetti sui miei collegamenti.
    const pool = Array.from({ length: 24 }, () => {
      const s = new Sprite(new SpriteMaterial({ map: tex, color: ink, transparent: true, opacity: 0, blending: AdditiveBlending, depthWrite: false }))
      s.scale.setScalar(0.26)
      scene.add(s)
      return { s, t: 1, dur: 1, to: 1, back: false }
    })
    const spawn = (to: number, back: boolean, dur: number) => {
      const p = pool.find((x) => x.t >= 1)
      if (p) Object.assign(p, { t: 0, to, back, dur })
    }
    const nextSpawn = new Map<number, number>()

    const resize = () => {
      const w = el.clientWidth || 300
      const h = el.clientHeight || 300
      renderer.setSize(w, h)
      camera.aspect = w / h
      const need = 2 * (R + size + 0.3)
      const fov = 34 * (Math.PI / 180)
      camera.position.z = Math.max(need / (2 * Math.tan(fov / 2)), need / (2 * Math.tan(fov / 2) * camera.aspect))
      camera.updateProjectionMatrix()
    }
    const ro = new ResizeObserver(resize)
    ro.observe(el)
    resize()

    const still = prefersReducedMotion()
    let raf = 0
    let last = performance.now()
    const t0 = last
    const chase = (cur: number, target: number, dt: number) => cur + (target - cur) * Math.min(1, dt * 4)

    const frame = (now: number) => {
      raf = requestAnimationFrame(frame)
      if (document.hidden) return
      const dt = Math.min(0.05, (now - last) / 1000)
      last = now
      const time = (now - t0) / 1000
      const { peers: ps, speaking: sp } = live.current
      const stateOf = (i: number) => ps.find((p) => p.pk === keys[i])?.state ?? 'waiting'

      for (const l of lines) {
        const mat = l.line.material as LineBasicMaterial
        if (l.mine) {
          const s = stateOf(l.b)
          const target = s === 'connected' ? 0.6 : s === 'connecting' ? 0.16 : s === 'failed' ? 0.05 : 0
          mat.opacity = chase(mat.opacity, target, dt)
          const at = nextSpawn.get(l.b) ?? 0
          if (now >= at && (s === 'connecting' || s === 'connected')) {
            spawn(l.b, Math.random() < 0.5, s === 'connecting' ? 0.8 : 1.2)
            nextSpawn.set(l.b, now + (s === 'connecting' ? 280 : 1400 + Math.random() * 900))
          }
        } else {
          // Tra due altri: visibile solo se entrambi sono collegati con me.
          const both = stateOf(l.a) === 'connected' && stateOf(l.b) === 'connected'
          mat.opacity = chase(mat.opacity, both ? 0.12 : 0, dt)
        }
      }
      for (const p of pool) {
        const m = p.s.material as SpriteMaterial
        if (p.t >= 1) {
          m.opacity = 0
          continue
        }
        p.t += dt / p.dur
        const k = Math.min(1, p.t)
        const e = k * k * (3 - 2 * k)
        if (p.back) p.s.position.lerpVectors(pos[p.to], pos[0], e)
        else p.s.position.lerpVectors(pos[0], pos[p.to], e)
        m.opacity = Math.sin(Math.PI * k) * 0.9
      }

      orbs.forEach((o, i) => {
        const talking = sp.includes(o.pk)
        o.glow = chase(o.glow, talking ? 1 : 0, dt)
        const u = (o.mat as ShaderMaterial).uniforms
        u.uTime.value = time * (1 + o.glow * 1.6) + i * 3
        u.uGlow.value = o.glow * 0.7
        u.uAmp.value = o.amp * (1 + o.glow * 0.9)
        const waiting = i > 0 && stateOf(i) !== 'connected'
        o.mesh.scale.setScalar(size * (1 + o.glow * 0.12) * (waiting ? 0.86 : 1))
      })

      renderer.render(scene, camera)
      if (still) cancelAnimationFrame(raf)
    }
    raf = requestAnimationFrame(frame)

    return () => {
      cancelAnimationFrame(raf)
      ro.disconnect()
      renderer.dispose()
      geo.dispose()
      tex.dispose()
      orbs.forEach((o) => o.mat.dispose())
      lines.forEach((l) => {
        l.line.geometry.dispose()
        ;(l.line.material as LineBasicMaterial).dispose()
      })
      pool.forEach((p) => (p.s.material as SpriteMaterial).dispose())
      renderer.domElement.remove()
    }
  }, [ids, tone])

  return <div ref={host} className={`wait-scene ${className}`} aria-hidden />
}
