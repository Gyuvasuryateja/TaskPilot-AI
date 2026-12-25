import React, { lazy, Suspense, useEffect, useRef, useState } from 'react'

const OrbScene = lazy(() => import('./OrbScene'))

export function SceneFallback() {
  return <div className="scene-fallback" aria-hidden="true">
    <i className="fallback-orb" /><i className="fallback-ring ring-a" />
    <i className="fallback-ring ring-b" /><i className="fallback-ring ring-c" />
  </div>
}

class SceneBoundary extends React.Component<{ children: React.ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  render() { return this.state.failed ? <SceneFallback /> : this.props.children }
}

export function ImmersiveVisual({ compact = false }: { compact?: boolean }) {
  const container = useRef<HTMLDivElement>(null)
  const [reduced, setReduced] = useState(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches)
  const saveData = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData
  useEffect(() => {
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)')
    const change = () => setReduced(motion.matches)
    motion.addEventListener('change', change)
    return () => motion.removeEventListener('change', change)
  }, [])
  useEffect(() => {
    const el = container.current
    if (!el || reduced || saveData) {
      el?.style.removeProperty('--scene-drift')
      return
    }
    let frame = 0
    const update = () => {
      frame = 0
      const rect = el.getBoundingClientRect()
      const drift = Math.max(-12, Math.min(12, (window.innerHeight / 2 - rect.top - rect.height / 2) * 0.035))
      el.style.setProperty('--scene-drift', drift + 'px')
    }
    const onScroll = () => { if (!frame) frame = requestAnimationFrame(update) }
    update()
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => { window.removeEventListener('scroll', onScroll); cancelAnimationFrame(frame) }
  }, [reduced, saveData])
  return <div ref={container} className={'immersive-visual' + (compact ? ' compact' : '')} aria-hidden="true">
    <div className="scene-layer">
      {reduced || saveData ? <SceneFallback /> :
        <SceneBoundary><Suspense fallback={<SceneFallback />}><OrbScene /></Suspense></SceneBoundary>}
    </div>
  </div>
}
