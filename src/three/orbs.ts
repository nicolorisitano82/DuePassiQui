import { IcosahedronGeometry, Mesh, PerspectiveCamera, Scene, WebGLRenderer } from 'three'
import { applyOrbParams, createOrbMaterial, orbParams, prefersReducedMotion, type OrbParams } from './orbMaterial'

/**
 * Motore UNICO per tutti gli avatar animati.
 *
 * I browser concedono pochi contesti WebGL per pagina (~16) e una lista può avere decine di
 * avatar: un solo renderer fuori schermo disegna, a turno, ogni avatar VISIBILE e copia il
 * risultato nel suo <canvas> 2D. 30 fotogrammi al secondo, fermo con l'app in background,
 * immobile con "riduci movimento". Senza WebGL resta il cerchio colorato (CSS).
 */

const RES = 192 // risoluzione interna (px): nitido fino a ~96 px CSS su schermi 2×
const FPS = 30

type Entry = {
  canvas: HTMLCanvasElement
  ctx: CanvasRenderingContext2D
  params: OrbParams
  visible: boolean
  drawn: boolean
}

class OrbEngine {
  private renderer: WebGLRenderer | null = null
  private scene = new Scene()
  private camera = new PerspectiveCamera(30, 1, 0.1, 20)
  private material = createOrbMaterial()
  private entries = new Set<Entry>()
  private byCanvas = new Map<Element, Entry>()
  private io: IntersectionObserver | null = null
  private raf = 0
  private last = 0
  private t0 = performance.now()
  failed = false

  private init() {
    if (this.renderer || this.failed) return !!this.renderer
    try {
      const canvas = document.createElement('canvas')
      const r = new WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: 'low-power' })
      r.setPixelRatio(1)
      r.setSize(RES, RES, false)
      r.setClearColor(0x000000, 0)
      canvas.addEventListener('webglcontextlost', (e) => {
        e.preventDefault()
        this.failed = true
      })
      this.renderer = r
      this.camera.position.set(0, 0, 5.2)
      this.scene.add(new Mesh(new IcosahedronGeometry(1, 24), this.material))
      this.io = new IntersectionObserver((list) => {
        for (const it of list) {
          const e = this.byCanvas.get(it.target)
          if (e) e.visible = it.isIntersecting
        }
      })
      return true
    } catch {
      this.failed = true
      return false
    }
  }

  /** Registra un <canvas> come avatar di `pubkey`. Ritorna la funzione per rimuoverlo. */
  register(canvas: HTMLCanvasElement, pubkey: string): () => void {
    if (!this.init()) return () => {}
    const ctx = canvas.getContext('2d')
    if (!ctx) return () => {}
    const entry: Entry = { canvas, ctx, params: orbParams(pubkey), visible: true, drawn: false }
    this.entries.add(entry)
    this.byCanvas.set(canvas, entry)
    this.io?.observe(canvas)
    this.start()
    return () => {
      this.entries.delete(entry)
      this.byCanvas.delete(canvas)
      this.io?.unobserve(canvas)
      if (!this.entries.size) cancelAnimationFrame(this.raf)
    }
  }

  private start() {
    cancelAnimationFrame(this.raf)
    const tick = (now: number) => {
      this.raf = requestAnimationFrame(tick)
      if (document.hidden || now - this.last < 1000 / FPS) return
      this.last = now
      this.frame(now)
    }
    this.raf = requestAnimationFrame(tick)
  }

  private frame(now: number) {
    const r = this.renderer
    if (!r || this.failed) return
    const still = prefersReducedMotion()
    const time = still ? 0 : (now - this.t0) / 1000
    for (const e of this.entries) {
      if (!e.visible || (still && e.drawn)) continue
      applyOrbParams(this.material, e.params)
      this.material.uniforms.uTime.value = time
      r.render(this.scene, this.camera)
      const { width, height } = e.canvas
      e.ctx.clearRect(0, 0, width, height)
      e.ctx.drawImage(r.domElement, 0, 0, width, height)
      e.drawn = true
    }
  }
}

export const orbs = new OrbEngine()
