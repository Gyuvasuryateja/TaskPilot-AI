import React, { useEffect, useRef, useState } from 'react'

function prefersReducedMotion() {
  return typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
}
export function AmbientGlow() {
  return <div className="fx-ambient" aria-hidden="true"><div className="fx-orb fx-orb-a" /><div className="fx-orb fx-orb-b" /><div className="fx-orb fx-orb-c" /></div>
}
export function ScrollProgress() {
  const barRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const update = () => {
      const max = document.documentElement.scrollHeight - window.innerHeight
      barRef.current?.style.setProperty('--scroll-progress', String(max > 0 ? Math.min(1, Math.max(0, window.scrollY / max)) : 0))
    }
    update(); window.addEventListener('scroll', update, { passive: true }); window.addEventListener('resize', update, { passive: true })
    return () => { window.removeEventListener('scroll', update); window.removeEventListener('resize', update) }
  }, [])
  return <div className="fx-scroll-progress" aria-hidden="true"><div ref={barRef} className="fx-scroll-progress-bar" /></div>
}
export function useScrollReveals(rootSelector = '.welcome-screen') {
  useEffect(() => {
    if (prefersReducedMotion()) return
    const root = document.querySelector(rootSelector); if (!root) return
    const nodes = Array.from(root.querySelectorAll<HTMLElement>('[data-reveal]')); if (!nodes.length) return
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) if (entry.isIntersecting) {
        const el = entry.target as HTMLElement
        el.classList.remove('is-hidden'); el.classList.add('is-visible'); observer.unobserve(el)
      }
    }, { threshold: 0.12, rootMargin: '0px 0px -36px 0px' })
    for (const el of nodes) {
      if (el.getBoundingClientRect().top < window.innerHeight * 0.92) el.classList.add('is-visible')
      else { el.classList.add('is-hidden'); observer.observe(el) }
    }
    return () => observer.disconnect()
  }, [rootSelector])
}
export function handleSpotlightMove(e: React.PointerEvent<HTMLElement>) {
  if (e.pointerType !== 'mouse' && e.pointerType !== 'pen') return
  const r = e.currentTarget.getBoundingClientRect()
  e.currentTarget.style.setProperty('--mx', (((e.clientX - r.left) / r.width) * 100).toFixed(1) + '%')
  e.currentTarget.style.setProperty('--my', (((e.clientY - r.top) / r.height) * 100).toFixed(1) + '%')
}
export function TiltFrame({ className = '', children }: { className?: string; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  const onMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (prefersReducedMotion() || (e.pointerType !== 'mouse' && e.pointerType !== 'pen') || !ref.current) return
    const r = ref.current.getBoundingClientRect()
    ref.current.style.setProperty('--ry', (((e.clientX - r.left) / r.width - 0.5) * 7).toFixed(2) + 'deg')
    ref.current.style.setProperty('--rx', (-(e.clientY - r.top) / r.height + 0.5) * 6 + 'deg')
  }
  const onLeave = () => { ref.current?.style.setProperty('--ry', '0deg'); ref.current?.style.setProperty('--rx', '0deg') }
  return <div ref={ref} className={'fx-tilt ' + className} onPointerMove={onMove} onPointerLeave={onLeave}>{children}</div>
}
export function CountUp({ value, suffix = '' }: { value: number; suffix?: string }) {
  const [display, setDisplay] = useState(value)
  const prevRef = useRef(value)
  useEffect(() => {
    if (prefersReducedMotion() || prevRef.current === value) { prevRef.current = value; setDisplay(value); return }
    const start = prevRef.current; const diff = value - start; let startTime = 0; let raf = 0
    const tick = (ts: number) => {
      if (!startTime) startTime = ts
      const t = Math.min(1, (ts - startTime) / 520)
      setDisplay(Math.round(start + diff * (1 - Math.pow(1 - t, 3))))
      if (t < 1) raf = requestAnimationFrame(tick); else prevRef.current = value
    }
    raf = requestAnimationFrame(tick); return () => cancelAnimationFrame(raf)
  }, [value])
  return <>{display}{suffix}</>
}
type Particle = { x: number; y: number; vx: number; vy: number; size: number; color: string; rotation: number; spin: number; alpha: number; life: number; maxLife: number }
const CONFETTI_COLORS = ['#3154D6', '#0F766E', '#F59E0B', '#E11D48', '#7A95FF', '#34D399']
let confettiFire: ((x?: number, y?: number) => void) | null = null
export function fireConfetti(x?: number, y?: number) { if (!prefersReducedMotion()) confettiFire?.(x, y) }
export function ConfettiLayer() {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const particlesRef = useRef<Particle[]>([])
  const rafRef = useRef(0)
  useEffect(() => {
    const canvas = canvasRef.current; const ctx = canvas?.getContext('2d'); if (!canvas || !ctx) return
    const resize = () => { canvas.width = window.innerWidth; canvas.height = window.innerHeight }
    resize(); window.addEventListener('resize', resize, { passive: true })
    const animate = () => {
      ctx.clearRect(0, 0, canvas.width, canvas.height); const next: Particle[] = []
      for (const p of particlesRef.current) {
        p.life++; p.x += p.vx; p.y += p.vy; p.vy += 0.22; p.vx *= 0.985; p.rotation += p.spin; p.alpha = Math.max(0, 1 - p.life / p.maxLife)
        if (p.life < p.maxLife && p.y < canvas.height + 40) {
          ctx.save(); ctx.globalAlpha = p.alpha; ctx.translate(p.x, p.y); ctx.rotate(p.rotation); ctx.fillStyle = p.color; ctx.fillRect(-p.size / 2, -p.size / 3, p.size, p.size * 0.62); ctx.restore(); next.push(p)
        }
      }
      particlesRef.current = next; rafRef.current = next.length ? requestAnimationFrame(animate) : 0
    }
    confettiFire = (originX?: number, originY?: number) => {
      const cx = originX ?? window.innerWidth * 0.5; const cy = originY ?? window.innerHeight * 0.36
      for (let i = 0; i < 42; i++) {
        const angle = -Math.PI / 2 + (Math.random() - 0.5) * 1.9; const speed = 4 + Math.random() * 7.5
        particlesRef.current.push({ x: cx, y: cy, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 1.5, size: 6 + Math.random() * 5, color: CONFETTI_COLORS[i % CONFETTI_COLORS.length], rotation: Math.random() * Math.PI * 2, spin: (Math.random() - 0.5) * 0.26, alpha: 1, life: 0, maxLife: 62 + Math.floor(Math.random() * 34) })
      }
      if (!rafRef.current) rafRef.current = requestAnimationFrame(animate)
    }
    return () => { confettiFire = null; window.removeEventListener('resize', resize); if (rafRef.current) cancelAnimationFrame(rafRef.current) }
  }, [])
  return <canvas ref={canvasRef} className="fx-confetti-canvas" aria-hidden="true" />
}
