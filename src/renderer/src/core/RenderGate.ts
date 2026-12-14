/**
 * RenderGate Singleton
 *
 * Centralizes zero-GPU background gating by combining:
 * 1. DOM `document.visibilityState === 'visible'`
 * 2. Electron Main process window minimize / restore / hide / show IPC events
 *
 * When `isActive()` becomes false, every `requestAnimationFrame` loop across Aether Player
 * cancels immediately while native HTMLAudioElement playback continues uninterrupted.
 */
type RenderGateListener = (isActive: boolean) => void

class RenderGate {
  private docVisible = typeof document !== 'undefined' ? document.visibilityState === 'visible' : true
  private winVisible = true
  private listeners = new Set<RenderGateListener>()
  private initialized = false

  constructor() {
    this.init()
  }

  private init(): void {
    if (this.initialized || typeof window === 'undefined') return
    this.initialized = true

    document.addEventListener('visibilitychange', () => {
      const nextDocVisible = document.visibilityState === 'visible'
      if (nextDocVisible !== this.docVisible) {
        const prev = this.isActive()
        this.docVisible = nextDocVisible
        this.notifyIfChanged(prev)
      }
    })

    if (window.aetherAPI?.windowControls?.isRenderActive) {
      void window.aetherAPI.windowControls.isRenderActive().then((active) => {
        const prev = this.isActive()
        this.winVisible = active
        this.notifyIfChanged(prev)
      })

      window.aetherAPI.windowControls.onRenderActiveChange((active) => {
        const prev = this.isActive()
        this.winVisible = active
        this.notifyIfChanged(prev)
      })
    }
  }

  private notifyIfChanged(prevActive: boolean): void {
    const nextActive = this.isActive()
    if (typeof document !== 'undefined') {
      document.documentElement.classList.toggle('aether-render-paused', !nextActive)
    }
    if (nextActive === prevActive) return
    for (const cb of this.listeners) {
      cb(nextActive)
    }
  }

  public isActive(): boolean {
    return this.docVisible && this.winVisible
  }

  public subscribe(listener: RenderGateListener): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }
}

const globalGate = globalThis as unknown as {
  __AETHER_RENDER_GATE__?: RenderGate
}

export const renderGate: RenderGate =
  globalGate.__AETHER_RENDER_GATE__ ?? (globalGate.__AETHER_RENDER_GATE__ = new RenderGate())
