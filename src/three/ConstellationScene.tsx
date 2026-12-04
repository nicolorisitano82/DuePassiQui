import { useEffect, useRef } from 'react'
import {
  AdditiveBlending, BufferGeometry, CanvasTexture, Color, Float32BufferAttribute, Group, Line, LineBasicMaterial,
  PerspectiveCamera, Points, PointsMaterial, Raycaster, Scene, Sprite, SpriteMaterial, Vector2, Vector3, WebGLRenderer,
} from 'three'
import { sha256 } from '@noble/hashes/sha2.js'
import { utf8ToBytes } from '@noble/hashes/utils.js'
import type { Star } from '../lib/stars'
import { prefersReducedMotion } from './orbMaterial'

/**
 * La tua costellazione: ogni persona conosciuta è una stella, in una posizione che dipende solo
 * dalla sua chiave (sempre la stessa). Le stelle sono unite nell'ordine in cui le hai conosciute,
 * quindi la forma racconta la tua storia. Si ruota trascinando; un tocco su una stella la sceglie.
 */

type Props = { stars: Star[]; onPick: (s: Star | null) => void; className?: string; captureRef?: (fn: () => string | null) => void }

function glow() {
  const c = document.createElement('canvas')
  c.width = c.height = 64
  const g = c.getContext('2d')!
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32)
  grad.addColorStop(0, 'rgba(255,255,255,1)')
  grad.addColorStop(0.18, 'rgba(255,255,255,0.9)')
  grad.addColorStop(0.45, 'rgba(255,255,255,0.25)')
  grad.addColorStop(1, 'rgba(255,255,255,0)')
  g.fillStyle = grad
  g.fillRect(0, 0, 64, 64)
  return new CanvasTexture(c)
}

/** Posizione sulla sfera e colore, ricavati dalla chiave. */
function place(pk: string) {
  const h = sha256(utf8ToBytes(`duepassiqui:star:${pk}`))
  const u = (h[0] * 256 + h[1]) / 65535
  const v = (h[2] * 256 + h[3]) / 65535
  const theta = u * Math.PI * 2
  const phi = Math.acos(2 * v - 1)
  const r = 2.4 + (h[4] / 255) * 0.8
  const pos = new Vector3(r * Math.sin(phi) * Math.cos(theta), r * Math.cos(phi) * 0.75, r * Math.sin(phi) * Math.sin(theta))
  const color = new Color().setHSL(h[5] / 255, 0.65, 0.72)
  return { pos, color }
}

export function ConstellationScene({ stars, onPick, className = '', captureRef }: Props) {
  const host = useRef<HTMLDivElement>(null)
  const pick = useRef(onPick)
  pick.current = onPick
  const key = stars.map((s) => s.pk + s.kind).join(',')

  useEffect(() => {
    const el = host.current
    if (!el) return
    let renderer: WebGLRenderer
    try {
      renderer = new WebGLRenderer({ alpha: true, antialias: true, preserveDrawingBuffer: true })
    } catch {
      return
    }
    renderer.setPixelRatio(Math.min(2, devicePixelRatio || 1))
    renderer.setClearColor(0x000000, 0)
    el.appendChild(renderer.domElement)

    const scene = new Scene()
    const camera = new PerspectiveCamera(45, 1, 0.1, 100)
    camera.position.set(0, 0.6, 8)
    camera.lookAt(0, 0, 0)
    const world = new Group()
    scene.add(world)
    const tex = glow()

    // Polvere di stelle sullo sfondo (fissa, uguale per tutti).
    const dust: number[] = []
    for (let i = 0; i < 380; i++) {
      const h = sha256(utf8ToBytes(`dust:${i}`))
      const r = 9 + (h[0] / 255) * 6
      const t = (h[1] / 255) * Math.PI * 2
      const p = Math.acos(2 * (h[2] / 255) - 1)
      dust.push(r * Math.sin(p) * Math.cos(t), r * Math.cos(p), r * Math.sin(p) * Math.sin(t))
    }
    const dustGeo = new BufferGeometry()
    dustGeo.setAttribute('position', new Float32BufferAttribute(dust, 3))
    const dustPts = new Points(dustGeo, new PointsMaterial({ color: 0xffffff, size: 0.035, transparent: true, opacity: 0.55 }))
    scene.add(dustPts)

    // Stelle: dalla più vecchia alla più recente.
    const ordered = [...stars].sort((a, b) => a.at - b.at)
    const sprites: Sprite[] = []
    const points: Vector3[] = []
    for (const s of ordered) {
      const { pos, color } = place(s.pk)
      const mat = new SpriteMaterial({ map: tex, color, transparent: true, depthWrite: false, blending: AdditiveBlending })
      const sp = new Sprite(mat)
      const size = s.kind === 'met' ? 0.85 : 0.48
      sp.scale.setScalar(size)
      sp.position.copy(pos)
      sp.userData = { star: s, base: size, phase: Math.random() * Math.PI * 2 }
      world.add(sp)
      sprites.push(sp)
      points.push(pos)
    }
    if (points.length > 1) {
      const lineGeo = new BufferGeometry().setFromPoints(points)
      world.add(new Line(lineGeo, new LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.28 })))
    }

    const resize = () => {
      const w = el.clientWidth || 1
      const h = el.clientHeight || 1
      renderer.setSize(w, h, false)
      camera.aspect = w / h
      // Schermo verticale: la telecamera si allontana quanto basta per tenere tutte le stelle.
      const fit = 4 / (Math.tan((camera.fov * Math.PI) / 360) * Math.min(1, camera.aspect))
      camera.position.set(0, 0.6, Math.min(22, Math.max(8, fit)))
      camera.lookAt(0, 0, 0)
      camera.updateProjectionMatrix()
    }
    resize()
    const ro = new ResizeObserver(resize)
    ro.observe(el)

    // Trascinare per ruotare, toccare per scegliere una stella.
    let dragging = false
    let moved = 0
    let lastX = 0
    let lastY = 0
    let velY = 0.0016
    const canvas = renderer.domElement
    const down = (e: PointerEvent) => {
      dragging = true
      moved = 0
      lastX = e.clientX
      lastY = e.clientY
      canvas.setPointerCapture(e.pointerId)
    }
    const move = (e: PointerEvent) => {
      if (!dragging) return
      const dx = e.clientX - lastX
      const dy = e.clientY - lastY
      moved += Math.abs(dx) + Math.abs(dy)
      world.rotation.y += dx * 0.006
      world.rotation.x = Math.max(-0.8, Math.min(0.8, world.rotation.x + dy * 0.004))
      velY = dx * 0.0004
      lastX = e.clientX
      lastY = e.clientY
    }
    const ray = new Raycaster()
    const up = (e: PointerEvent) => {
      dragging = false
      if (moved > 8) return
      const rect = canvas.getBoundingClientRect()
      const ndc = new Vector2(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1)
      ray.setFromCamera(ndc, camera)
      const hit = ray.intersectObjects(sprites)[0]
      pick.current((hit?.object.userData.star as Star) ?? null)
    }
    canvas.addEventListener('pointerdown', down)
    canvas.addEventListener('pointermove', move)
    canvas.addEventListener('pointerup', up)

    captureRef?.(() => {
      renderer.render(scene, camera)
      try {
        return canvas.toDataURL('image/png')
      } catch {
        return null
      }
    })

    const still = prefersReducedMotion()
    let raf = 0
    const t0 = performance.now()
    const loop = () => {
      const t = (performance.now() - t0) / 1000
      if (!dragging && !still) {
        world.rotation.y += velY
        velY += (0.0016 - velY) * 0.02
      }
      for (const sp of sprites) {
        const d = sp.userData as { base: number; phase: number }
        sp.scale.setScalar(d.base * (still ? 1 : 0.88 + 0.12 * Math.sin(t * 1.6 + d.phase)))
      }
      dustPts.rotation.y = t * 0.01
      renderer.render(scene, camera)
      raf = requestAnimationFrame(loop)
    }
    loop()

    return () => {
      cancelAnimationFrame(raf)
      ro.disconnect()
      canvas.removeEventListener('pointerdown', down)
      canvas.removeEventListener('pointermove', move)
      canvas.removeEventListener('pointerup', up)
      renderer.dispose()
      el.removeChild(canvas)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])

  return <div ref={host} className={className} />
}
