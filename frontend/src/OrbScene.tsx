import { useEffect, useRef, useState } from 'react'
import * as THREE from 'three'
import { SceneFallback } from './ImmersiveVisual'

export default function OrbScene() {
  const host = useRef<HTMLDivElement>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    const el = host.current
    if (!el) return
    let renderer: THREE.WebGLRenderer
    try {
      renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, powerPreference: 'low-power' })
    } catch {
      setFailed(true)
      return
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5))
    renderer.setClearColor(0x000000, 0)
    renderer.toneMapping = THREE.ACESFilmicToneMapping
    renderer.toneMappingExposure = 1.35
    el.appendChild(renderer.domElement)

    const scene = new THREE.Scene()
    const camera = new THREE.OrthographicCamera(-2.4, 2.4, 2.4, -2.4, 0.1, 40)
    camera.position.z = 9
    const sculpture = new THREE.Group()
    scene.add(sculpture)
    const pearl = new THREE.MeshPhysicalMaterial({
      color: 0x8975ff, metalness: 0.65, roughness: 0.2, clearcoat: 1,
      clearcoatRoughness: 0.15, iridescence: 0.8, iridescenceIOR: 1.35,
      iridescenceThicknessRange: [160, 420],
    })
    const knot = new THREE.Mesh(new THREE.TorusKnotGeometry(0.72, 0.23, 180, 28, 2, 3), pearl)
    knot.rotation.set(0.38, -0.4, -0.28)
    sculpture.add(knot)
    const ringMaterial = new THREE.MeshStandardMaterial({
      color: 0xa99aff, emissive: 0x5544a8, emissiveIntensity: 0.65, metalness: 0.65, roughness: 0.28,
    })
    const rings = new THREE.Group()
    sculpture.add(rings)
    const ringSettings = [
      { radius: 1.48, tilt: [1.05, 0.22, 0.28] },
      { radius: 1.8, tilt: [0.88, -0.38, -0.52] },
      { radius: 2.02, tilt: [1.2, 0.28, 0.65] },
    ]
    const satelliteMaterial = new THREE.MeshPhysicalMaterial({
      color: 0x72dfff, emissive: 0x247a9e, emissiveIntensity: 1.1, metalness: 0.3, roughness: 0.2,
    })
    ringSettings.forEach(({ radius, tilt }, index) => {
      const orbit = new THREE.Group()
      orbit.rotation.set(tilt[0], tilt[1], tilt[2])
      orbit.add(new THREE.Mesh(new THREE.TorusGeometry(radius, index === 0 ? 0.012 : 0.008, 8, 140), ringMaterial))
      if (index < 2) {
        const satellite = new THREE.Mesh(new THREE.SphereGeometry(index ? 0.05 : 0.075, 16, 12), satelliteMaterial)
        const angle = index ? 3.9 : 0.45
        satellite.position.set(Math.cos(angle) * radius, Math.sin(angle) * radius, 0)
        orbit.add(satellite)
      }
      rings.add(orbit)
    })
    const points = new Float32Array(72 * 3)
    for (let i = 0; i < 72; i++) {
      const angle = i * 2.399963
      const radius = 1.1 + ((i * 37) % 100) / 100 * 1.15
      points[i * 3] = Math.cos(angle) * radius
      points[i * 3 + 1] = Math.sin(angle) * radius
      points[i * 3 + 2] = (((i * 19) % 100) / 100 - 0.5) * 1.8
    }
    const dustGeometry = new THREE.BufferGeometry()
    dustGeometry.setAttribute('position', new THREE.BufferAttribute(points, 3))
    const dust = new THREE.Points(dustGeometry, new THREE.PointsMaterial({
      color: 0xb2a8ff, size: 0.024, transparent: true, opacity: 0.7, depthWrite: false,
    }))
    sculpture.add(dust)
    scene.add(new THREE.AmbientLight(0x9286ff, 1.1))
    const key = new THREE.DirectionalLight(0xe5ddff, 4.3)
    key.position.set(3, 4, 5)
    scene.add(key)
    const rim = new THREE.PointLight(0x35cbff, 18, 12)
    rim.position.set(-3, 1, 2)
    scene.add(rim)
    const fill = new THREE.PointLight(0xff73b8, 12, 10)
    fill.position.set(2, -3, 2)
    scene.add(fill)

    const motion = window.matchMedia('(prefers-reduced-motion: reduce)')
    let visible = true, lost = false, frame = 0, last = 0, elapsed = 0
    let targetX = 0, targetY = 0, pointerX = 0, pointerY = 0
    const render = () => renderer.render(scene, camera)
    const resize = () => {
      const width = Math.max(1, el.clientWidth), height = Math.max(1, el.clientHeight)
      const aspect = width / height
      const halfHeight = aspect < 1 ? 2.4 / aspect : 2.4
      camera.left = -halfHeight * aspect
      camera.right = halfHeight * aspect
      camera.top = halfHeight
      camera.bottom = -halfHeight
      camera.updateProjectionMatrix()
      renderer.setSize(width, height, false)
      if (!lost) render()
    }
    const tick = (time: number) => {
      frame = 0
      if (!visible || document.hidden || lost || motion.matches) return
      if (!last || time - last >= 32) {
        const delta = last ? Math.min(0.1, (time - last) / 1000) : 0
        elapsed += delta
        last = time
        pointerX += (targetX - pointerX) * 0.08
        pointerY += (targetY - pointerY) * 0.08
        sculpture.rotation.y = Math.sin(elapsed * 0.28) * 0.28 + pointerX * 0.32
        sculpture.rotation.x = Math.cos(elapsed * 0.23) * 0.1 + pointerY * 0.22
        knot.rotation.z = -0.28 + elapsed * 0.08
        render()
      }
      frame = requestAnimationFrame(tick)
    }
    const refreshMotion = () => {
      cancelAnimationFrame(frame)
      frame = 0
      last = 0
      if (visible && !document.hidden && !lost && !motion.matches) frame = requestAnimationFrame(tick)
      else if (!lost) render()
    }
    const move = (event: PointerEvent) => {
      if (motion.matches || event.pointerType === 'touch') return
      const rect = el.getBoundingClientRect()
      targetX = ((event.clientX - rect.left) / rect.width - 0.5) * 2
      targetY = ((event.clientY - rect.top) / rect.height - 0.5) * 2
    }
    const leave = () => { targetX = 0; targetY = 0 }
    const contextLost = (event: Event) => {
      event.preventDefault()
      lost = true
      cancelAnimationFrame(frame)
      setFailed(true)
    }
    const observer = new ResizeObserver(resize)
    observer.observe(el)
    const intersection = new IntersectionObserver(entries => {
      visible = entries[0]?.isIntersecting ?? true
      refreshMotion()
    })
    intersection.observe(el)
    el.addEventListener('pointermove', move)
    el.addEventListener('pointerleave', leave)
    renderer.domElement.addEventListener('webglcontextlost', contextLost)
    document.addEventListener('visibilitychange', refreshMotion)
    motion.addEventListener('change', refreshMotion)
    resize()
    refreshMotion()
    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
      intersection.disconnect()
      el.removeEventListener('pointermove', move)
      el.removeEventListener('pointerleave', leave)
      renderer.domElement.removeEventListener('webglcontextlost', contextLost)
      document.removeEventListener('visibilitychange', refreshMotion)
      motion.removeEventListener('change', refreshMotion)
      const geometries = new Set<THREE.BufferGeometry>()
      const materials = new Set<THREE.Material>()
      scene.traverse(object => {
        if (object instanceof THREE.Mesh || object instanceof THREE.Points) {
          geometries.add(object.geometry)
          const list = Array.isArray(object.material) ? object.material : [object.material]
          list.forEach(material => materials.add(material))
        }
      })
      geometries.forEach(geometry => geometry.dispose())
      materials.forEach(material => material.dispose())
      renderer.dispose()
      renderer.domElement.remove()
    }
  }, [])
  return <div ref={host} className="orb-canvas">{failed && <SceneFallback />}</div>
}
