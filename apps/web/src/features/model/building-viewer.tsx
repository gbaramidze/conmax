import { useEffect, useRef, useState, type MutableRefObject } from 'react'
import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js'
import { LogOut, PersonStanding } from 'lucide-react'
import { tr } from '@/lib/tr'
import { rolesOf, WalkGrid, Walker, type WalkPlan } from './walk'

/**
 * Схематичный 3D-вид здания из GLB (см. scripts/model/ifc-to-glb.mjs): по узлу на этаж, внутри — меши по видам элементов.
 *
 * Навигация — «как в лифте»: без выбранного этажа видно всё здание, наведение подсвечивает этаж, нажатие выбирает его.
 * Выбранный этаж показывается разрезом: всё выше скрыто, стены срезаны на высоте 1,4 м над полом (как на плане этажа),
 * камера плавно смотрит на этаж сверху. Этаж под курсором определяется по высоте попадания в коробку этажа
 * (без перебора миллионов треугольников), поэтому наведение работает мгновенно и на большой модели.
 *
 * Прогулка (как человечек в Google Street View): человечка опускают на пол выбранного этажа — камера встаёт на высоту
 * глаз, разрез снимается, дальше ходим клавишами или нажатием на пол, осматриваемся перетаскиванием. Проходимость
 * считается по сетке этажа (см. walk.ts): сквозь стены не пройти, двери и лестницы проходимы.
 */
export interface ViewerFloor {
  gid: string
  /** уровень пола в координатах модели, м */
  y: number
  label: string
  /** окраска этажа (#rrggbb) или null */
  color: string | null
}

/** Управление прогулкой со страницы: человечка перетаскивают с кнопки на этаж */
export interface WalkHandle {
  /** показать на полу, куда встанет человечек; false — в этой точке встать негде */
  preview: (clientX: number, clientY: number) => boolean
  /** поставить человечка в точку экрана и начать прогулку; false — встать негде */
  place: (clientX: number, clientY: number) => boolean
  clearPreview: () => void
  exit: () => void
}

interface StoreyRuntime {
  gid: string
  node: THREE.Object3D
  box: THREE.Box3
  /** рамка для камеры: основная масса этажа без далёких одиночных элементов (подпорные стены участка, площадки) */
  frame: THREE.Box3
  materials: { mat: THREE.MeshLambertMaterial; base: THREE.Color; tintable: boolean }[]
}

interface Level {
  gid: string
  y: number
  name: string
  s: StoreyRuntime
}

const CUT_HEIGHT = 1.4
const WALK_FOV = 70

/**
 * Рамка плана этажа по основной массе вершин (от 2-го до 98-го процентиля по X и Z): одиночные далёкие элементы —
 * подпорная стена участка, отдельная площадка — не раздувают кадр, и этаж не получается мелким посреди пустоты.
 */
function robustFrame(node: THREE.Object3D): THREE.Box3 | null {
  const xs: number[] = []
  const zs: number[] = []
  const v = new THREE.Vector3()
  node.traverse((o) => {
    const mesh = o as THREE.Mesh
    if (!mesh.isMesh) return
    const pos = mesh.geometry.getAttribute('position')
    if (!pos) return
    const step = Math.max(1, Math.floor(pos.count / 20000))
    for (let i = 0; i < pos.count; i += step) {
      v.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld)
      xs.push(v.x)
      zs.push(v.z)
    }
  })
  if (xs.length < 10) return null
  xs.sort((a, b) => a - b)
  zs.sort((a, b) => a - b)
  const q = (a: number[], p: number) => a[Math.min(a.length - 1, Math.max(0, Math.round((a.length - 1) * p)))]
  return new THREE.Box3(new THREE.Vector3(q(xs, 0.02), 0, q(zs, 0.02)), new THREE.Vector3(q(xs, 0.98), 0, q(zs, 0.98)))
}
const TINTABLE = new Set(['wall', 'slab', 'structure', 'other', 'stair'])
const categoryOf = (o: THREE.Object3D) => String(o.parent?.userData?.category ?? o.userData?.category ?? o.name)

export function BuildingViewer({
  buffer,
  floors,
  selected,
  onSelect,
  onReady,
  walkRef,
  placing = false,
  onWalkChange,
  onWalkFloor,
}: {
  buffer: ArrayBuffer
  floors: ViewerFloor[]
  selected: string | null
  onSelect: (gid: string) => void
  onReady?: () => void
  /** сюда просмотрщик кладёт управление прогулкой */
  walkRef?: MutableRefObject<WalkHandle | null>
  /** режим «нажмите на пол, куда поставить человечка» */
  placing?: boolean
  onWalkChange?: (walking: boolean) => void
  /** человек перешёл на другой этаж (по лестнице) */
  onWalkFloor?: (gid: string) => void
}) {
  const host = useRef<HTMLDivElement>(null)
  const marker = useRef<HTMLCanvasElement>(null)
  const api = useRef<{
    storeys: Map<string, StoreyRuntime>
    setState: (floors: ViewerFloor[], selected: string | null, hover: string | null) => void
    focus: (gid: string | null) => void
    teleport: (x: number, z: number) => void
    exit: () => void
  } | null>(null)
  const [hover, setHover] = useState<{ gid: string; x: number; y: number } | null>(null)
  const [failed, setFailed] = useState(false)
  const [walkView, setWalkView] = useState<{ plan: WalkPlan; gid: string; name: string } | null>(null)
  const [aim, setAim] = useState(false)
  const latest = useRef({ floors, selected, onSelect, hover: null as string | null, placing, onWalkChange, onWalkFloor })
  latest.current.floors = floors
  latest.current.selected = selected
  latest.current.onSelect = onSelect
  latest.current.placing = placing
  latest.current.onWalkChange = onWalkChange
  latest.current.onWalkFloor = onWalkFloor

  useEffect(() => {
    const el = host.current
    if (!el) return
    const handleRef = walkRef
    // latest.current — один и тот же объект, поля в нём обновляются при каждой отрисовке
    const live = latest.current
    let disposed = false
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' })
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    renderer.setClearColor(0x000000, 0)
    renderer.localClippingEnabled = true
    renderer.domElement.style.display = 'block'
    renderer.domElement.style.touchAction = 'none'
    el.appendChild(renderer.domElement)

    const scene = new THREE.Scene()
    scene.add(new THREE.HemisphereLight(0xffffff, 0x8d939c, 2.4))
    const sun = new THREE.DirectionalLight(0xffffff, 1.5)
    sun.position.set(0.8, 2, 1.3)
    scene.add(sun)
    const camera = new THREE.PerspectiveCamera(40, 1, 0.5, 5000)
    const controls = new OrbitControls(camera, renderer.domElement)
    controls.enableDamping = true
    controls.dampingFactor = 0.12
    controls.screenSpacePanning = true
    controls.maxPolarAngle = Math.PI * 0.495
    controls.minDistance = 5
    controls.maxDistance = 1500

    const cut = new THREE.Plane(new THREE.Vector3(0, -1, 0), 1e6)
    const storeys = new Map<string, StoreyRuntime>()
    const whole = new THREE.Box3()
    let levels: Level[] = []
    let overview = { near: 0.5, far: 5000 }

    // ───── прогулка: человечек, сетка проходимости, кружок на полу ─────
    let walk: Walker | null = null
    let walkTween: { pos: THREE.Vector3; quat: THREE.Quaternion; fov: number; start: number; ms: number } | null = null
    let gridState: { grid: WalkGrid; level: Level; lo: number; hi: number } | null = null
    let plan: WalkPlan | null = null

    const disc = new THREE.Group()
    {
      const ring = new THREE.Mesh(new THREE.RingGeometry(0.2, 0.28, 40), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.95, depthTest: false }))
      const fill = new THREE.Mesh(new THREE.CircleGeometry(0.2, 40), new THREE.MeshBasicMaterial({ color: 0x3b82f6, transparent: true, opacity: 0.35, depthTest: false }))
      for (const m of [ring, fill]) {
        m.rotation.x = -Math.PI / 2
        m.renderOrder = 10
        disc.add(m)
      }
      disc.visible = false
      scene.add(disc)
    }
    const showDisc = (p: THREE.Vector3 | null, scale = 1) => {
      disc.visible = !!p
      if (p) {
        disc.position.set(p.x, p.y + 0.02, p.z)
        disc.scale.setScalar(scale)
      }
      request()
    }

    /** этажи, по которым ходят: сопоставленные со структурой (служебные уровни модели не в счёт), иначе все */
    const walkLevels = () => {
      const listed = new Set(latest.current.floors.map((f) => f.gid))
      const own = levels.filter((l) => listed.has(l.gid))
      return own.length ? own : levels
    }
    const levelAt = (foot: number) => {
      const list = walkLevels()
      let best = list[0]
      for (const l of list) if (l.y <= foot + 0.3) best = l
      return best
    }
    const refreshPlan = () => {
      if (!gridState) return
      const { grid, level } = gridState
      plan = grid.plan(level.s.frame, level.y)
      setWalkView({ plan, gid: level.gid, name: level.name })
    }
    /** сетка вокруг этажа, на котором сейчас ступни; пересобирается при переходе на другой этаж */
    const gridAt = (foot: number): WalkGrid => {
      if (gridState && foot >= gridState.lo && foot < gridState.hi) return gridState.grid
      const level = levelAt(foot)
      const list = walkLevels()
      const i = list.indexOf(level)
      const lo = i <= 0 ? -Infinity : level.y - 0.3
      const hi = i + 1 < list.length ? list[i + 1].y - 0.3 : Infinity
      // сетка годится, пока ступни между этим полом и следующим: по высоте нужен только этот слой
      // (с запасом на спуск по лестнице и рост человека); лестница вниз и плита бывают у этажа ниже — берём и его
      const yMin = level.y - 1.5
      const yMax = (Number.isFinite(hi) ? hi + 0.3 : level.y + 4) + 2
      const near = levels.filter((l) => !l.s.box.isEmpty() && l.s.box.max.y >= yMin && l.s.box.min.y <= yMax)
      const box = new THREE.Box3()
      for (const l of near) box.union(l.s.box)
      const t0 = performance.now()
      const grid = new WalkGrid(box.isEmpty() ? whole : box, yMin, yMax)
      for (const l of near) {
        l.s.node.traverse((o) => {
          const mesh = o as THREE.Mesh
          if (mesh.isMesh) grid.addMesh(mesh, rolesOf(categoryOf(mesh)))
        })
      }
      if (import.meta.env.DEV) console.debug('[walk] сетка этажа', level.name, Math.round(performance.now() - t0), 'мс')
      const changed = gridState?.level.gid !== level.gid
      gridState = { grid, level, lo, hi }
      if (walk) {
        refreshPlan()
        if (changed) latest.current.onWalkFloor?.(level.gid)
      }
      return grid
    }

    const ray = new THREE.Raycaster()
    const ndc = new THREE.Vector2()
    const setRay = (clientX: number, clientY: number) => {
      const r = renderer.domElement.getBoundingClientRect()
      ndc.set(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1)
      ray.setFromCamera(ndc, camera)
    }

    /** место на полу выбранного этажа под точкой экрана (сверху, в разрезе) */
    const spotAt = (clientX: number, clientY: number) => {
      const sel = latest.current.selected
      const level = levels.find((l) => l.gid === sel)
      if (!level) return null
      setRay(clientX, clientY)
      const p = ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -level.y), new THREE.Vector3())
      if (!p) return null
      return gridAt(level.y).findSpot(p.x, p.z, level.y)
    }

    const startWalk = (spot: { x: number; z: number; foot: number }) => {
      // смотрим туда же, куда смотрели на этаж сверху
      const dir = camera.getWorldDirection(new THREE.Vector3())
      const yaw = Math.hypot(dir.x, dir.z) > 1e-3 ? Math.atan2(-dir.x, -dir.z) : 0
      walk = new Walker(camera, gridAt, spot, yaw)
      walkTween = { pos: camera.position.clone(), quat: camera.quaternion.clone(), fov: camera.fov, start: performance.now(), ms: reduceMotion ? 0 : 900 }
      tween = null
      controls.enabled = false
      camera.near = 0.05
      camera.far = 800
      camera.updateProjectionMatrix()
      disc.visible = false
      setState(latest.current.floors, latest.current.selected, null)
      setHover(null)
      refreshPlan()
      latest.current.onWalkChange?.(true)
      request()
    }

    const exitWalk = () => {
      if (!walk) return
      const dir = camera.getWorldDirection(new THREE.Vector3())
      walk = null
      walkTween = null
      gridState = null
      plan = null
      disc.visible = false
      camera.fov = 40
      camera.near = overview.near
      camera.far = overview.far
      camera.updateProjectionMatrix()
      controls.target.copy(camera.position).add(dir.multiplyScalar(8))
      controls.enabled = true
      setWalkView(null)
      setAim(false)
      setState(latest.current.floors, latest.current.selected, null)
      latest.current.onWalkChange?.(false)
      focus(latest.current.selected)
    }

    const teleport = (x: number, z: number) => {
      if (!walk || !gridState) return
      const spot = gridState.grid.findSpot(x, z, gridState.level.y)
      if (!spot) return
      walk.teleport(spot)
      request()
    }

    if (walkRef) {
      walkRef.current = {
        preview: (x, y) => {
          if (walk) return false
          const spot = spotAt(x, y)
          showDisc(spot ? new THREE.Vector3(spot.x, spot.foot, spot.z) : null, 2.5)
          return !!spot
        },
        place: (x, y) => {
          if (walk) return false
          const spot = spotAt(x, y)
          if (!spot) {
            showDisc(null)
            return false
          }
          startWalk(spot)
          return true
        },
        clearPreview: () => {
          if (!walk) showDisc(null)
        },
        exit: exitWalk,
      }
    }

    // ───── отрисовка ─────
    let frame = 0
    let last = performance.now()
    const pose = { pos: new THREE.Vector3(), quat: new THREE.Quaternion() }
    const render = () => {
      frame = 0
      const now = performance.now()
      let dt = (now - last) / 1000
      last = now
      if (dt > 0.1) dt = 1 / 60
      let more = false
      if (walk) {
        if (walkTween) {
          // плавно «спускаемся» к человечку: положение, поворот и угол обзора
          walk.pose(pose.pos, pose.quat)
          const k = walkTween.ms ? Math.min(1, (now - walkTween.start) / walkTween.ms) : 1
          const e = k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2
          camera.position.lerpVectors(walkTween.pos, pose.pos, e)
          camera.quaternion.slerpQuaternions(walkTween.quat, pose.quat, e)
          camera.fov = walkTween.fov + (WALK_FOV - walkTween.fov) * e
          camera.updateProjectionMatrix()
          if (k >= 1) {
            walkTween = null
            walk.apply()
          }
          more = true
        } else {
          more = walk.tick(dt)
        }
        drawMarker()
      } else {
        more = controls.update()
      }
      renderer.render(scene, camera)
      if (more || tween) request()
    }
    const request = () => {
      if (!frame && !disposed) frame = requestAnimationFrame(render)
    }
    controls.addEventListener('change', request)

    /** точка человечка и сектор взгляда на мини-карте */
    const drawMarker = () => {
      const c = marker.current
      if (!c || !plan || !walk) return
      const dpr = window.devicePixelRatio || 1
      const w = c.clientWidth
      const h = c.clientHeight
      if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) {
        c.width = Math.round(w * dpr)
        c.height = Math.round(h * dpr)
      }
      const ctx = c.getContext('2d')
      if (!ctx) return
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, w, h)
      const s = w / plan.canvas.width
      const px = ((walk.x - plan.x0) / plan.cell) * s
      const pz = ((walk.z - plan.z0) / plan.cell) * s
      const ang = Math.atan2(-Math.cos(walk.yaw), -Math.sin(walk.yaw))
      const half = ((camera.fov * camera.aspect) / 2) * (Math.PI / 180)
      ctx.beginPath()
      ctx.moveTo(px, pz)
      ctx.arc(px, pz, 26, ang - Math.min(half, 1.2), ang + Math.min(half, 1.2))
      ctx.closePath()
      ctx.fillStyle = 'rgba(59,130,246,0.28)'
      ctx.fill()
      ctx.beginPath()
      ctx.arc(px, pz, 5, 0, Math.PI * 2)
      ctx.fillStyle = '#2563eb'
      ctx.fill()
      ctx.lineWidth = 2
      ctx.strokeStyle = '#fff'
      ctx.stroke()
    }

    const resize = () => {
      const w = el.clientWidth || 1
      const h = el.clientHeight || 1
      renderer.setSize(w, h, false)
      renderer.domElement.style.width = '100%'
      renderer.domElement.style.height = '100%'
      camera.aspect = w / h
      camera.updateProjectionMatrix()
      request()
    }
    const ro = new ResizeObserver(resize)
    ro.observe(el)
    resize()

    // плавный перелёт камеры
    let tween: { from: THREE.Vector3; to: THREE.Vector3; tFrom: THREE.Vector3; tTo: THREE.Vector3; start: number; ms: number } | null = null
    const fly = (pos: THREE.Vector3, target: THREE.Vector3) => {
      if (reduceMotion) {
        camera.position.copy(pos)
        controls.target.copy(target)
        request()
        return
      }
      tween = { from: camera.position.clone(), to: pos, tFrom: controls.target.clone(), tTo: target, start: performance.now(), ms: 550 }
      const step = () => {
        if (!tween || disposed) return
        const k = Math.min(1, (performance.now() - tween.start) / tween.ms)
        const e = 1 - Math.pow(1 - k, 3)
        camera.position.lerpVectors(tween.from, tween.to, e)
        controls.target.lerpVectors(tween.tFrom, tween.tTo, e)
        request()
        if (k < 1) requestAnimationFrame(step)
        else tween = null
      }
      requestAnimationFrame(step)
    }
    const fitDistance = (size: number) => size / 2 / Math.tan((camera.fov * Math.PI) / 360) / Math.min(1, camera.aspect) * 1.15

    const focus = (gid: string | null) => {
      if (whole.isEmpty() || walk) return
      const s = gid ? storeys.get(gid) : undefined
      if (!s) {
        const c = whole.getCenter(new THREE.Vector3())
        const size = whole.getSize(new THREE.Vector3())
        const d = fitDistance(Math.max(size.y, Math.hypot(size.x, size.z) * 0.8))
        fly(c.clone().add(new THREE.Vector3(0.75, 0.42, 1).normalize().multiplyScalar(d)), c)
        return
      }
      const c = s.frame.getCenter(new THREE.Vector3())
      c.y = s.box.min.y + 0.5
      const size = s.frame.getSize(new THREE.Vector3())
      // этаж повёрнут к камере под углом и виден в перспективе — берём диагональ плана с запасом
      const d = fitDistance(Math.hypot(size.x, size.z)) * 1.1
      fly(c.clone().add(new THREE.Vector3(0.25, 1, 0.5).normalize().multiplyScalar(d)), c)
    }

    const setState = (list: ViewerFloor[], sel: string | null, hov: string | null) => {
      // на прогулке видно всё здание как есть: без разреза, окраски и приглушения
      if (walk) {
        cut.constant = 1e6
        for (const s of storeys.values()) {
          s.node.visible = true
          for (const m of s.materials) {
            m.mat.color.copy(m.base)
            m.mat.emissive.setHex(0x000000)
          }
        }
        request()
        return
      }
      const selFloor = sel ? list.find((f) => f.gid === sel) : undefined
      cut.constant = selFloor ? selFloor.y + CUT_HEIGHT : 1e6
      const colorOf = new Map(list.map((f) => [f.gid, f.color]))
      const tmp = new THREE.Color()
      for (const s of storeys.values()) {
        const floor = list.find((f) => f.gid === s.gid)
        // при выбранном этаже выше него ничего не видно; ниже — видно (подиум, соседние объёмы), но приглушённо
        s.node.visible = !selFloor || (floor ? floor.y <= selFloor.y + 0.01 : s.box.min.y <= selFloor.y + 0.01)
        const below = !!selFloor && s.gid !== sel
        const tint = colorOf.get(s.gid)
        for (const m of s.materials) {
          m.mat.color.copy(m.base)
          if (tint && m.tintable) m.mat.color.lerp(tmp.set(tint), 0.6)
          if (below) m.mat.color.lerp(tmp.set(0xd4d4d8), 0.55)
          m.mat.emissive.setHex(s.gid === hov && s.gid !== sel ? 0x2b3a55 : 0x000000)
        }
      }
      request()
    }

    const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder)
    loader.parse(
      buffer.slice(0),
      '',
      (gltf) => {
        if (disposed) return
        const root = gltf.scene
        for (const node of [...root.children]) {
          const gid = node.userData?.gid as string | undefined
          if (!gid) continue
          const mats: StoreyRuntime['materials'] = []
          node.traverse((o) => {
            const mesh = o as THREE.Mesh
            if (!mesh.isMesh) return
            const src = mesh.material as THREE.MeshStandardMaterial
            const transparent = src.transparent || src.opacity < 1
            const mat = new THREE.MeshLambertMaterial({
              color: src.color.clone(),
              flatShading: true,
              side: THREE.DoubleSide,
              transparent,
              opacity: src.opacity,
              depthWrite: !transparent,
              clippingPlanes: [cut],
            })
            src.dispose()
            mesh.material = mat
            mats.push({ mat, base: src.color.clone(), tintable: TINTABLE.has(categoryOf(o)) })
          })
          storeys.set(gid, { gid, node, box: new THREE.Box3(), frame: new THREE.Box3(), materials: mats })
        }
        scene.add(root)
        root.updateMatrixWorld(true)
        // коробка этажа: план — по его геометрии, высота — от его пола до пола следующего этажа
        const ordered = [...storeys.values()]
          .map((s) => ({ s, y: Number(s.node.userData.y ?? 0) }))
          .sort((a, b) => a.y - b.y)
        ordered.forEach(({ s, y }, i) => {
          const b = new THREE.Box3().setFromObject(s.node)
          if (b.isEmpty()) return
          const top = i + 1 < ordered.length ? ordered[i + 1].y : Math.max(b.max.y, y + 3.5)
          b.min.y = y
          b.max.y = Math.max(top, y + 0.3)
          s.box.copy(b)
          s.frame.copy(robustFrame(s.node) ?? b)
          s.frame.min.y = b.min.y
          s.frame.max.y = b.max.y
          whole.union(new THREE.Box3().setFromObject(s.node))
        })
        levels = ordered.map(({ s, y }) => ({ gid: s.gid, y, name: String(s.node.userData.name ?? s.node.name ?? ''), s }))
        // ближняя и дальняя плоскости камеры — по размеру здания
        const size = whole.getSize(new THREE.Vector3()).length()
        camera.near = Math.max(0.2, size / 2000)
        camera.far = size * 8
        camera.updateProjectionMatrix()
        overview = { near: camera.near, far: camera.far }
        api.current = { storeys, setState, focus, teleport, exit: exitWalk }
        setState(latest.current.floors, latest.current.selected, null)
        const c = whole.getCenter(new THREE.Vector3())
        controls.target.copy(c)
        camera.position.copy(c.clone().add(new THREE.Vector3(0.75, 0.42, 1).normalize().multiplyScalar(fitDistance(whole.getSize(new THREE.Vector3()).y * 1.1))))
        focus(latest.current.selected)
        request()
        onReady?.()
      },
      () => setFailed(true),
    )

    // этаж под указателем: ближайшая коробка видимого этажа, которую пересекает луч
    const hit = new THREE.Vector3()
    const pick = (clientX: number, clientY: number): string | null => {
      setRay(clientX, clientY)
      let best: string | null = null
      let bestD = Infinity
      const sel = latest.current.floors.find((f) => f.gid === latest.current.selected)
      for (const s of storeys.values()) {
        if (!s.node.visible || s.box.isEmpty()) continue
        if (!latest.current.floors.some((f) => f.gid === s.gid)) continue
        // у выбранного этажа срезан верх — коробка тоже по срезу
        const box = sel && s.gid === sel.gid ? s.box.clone().set(s.box.min, new THREE.Vector3(s.box.max.x, Math.min(s.box.max.y, sel.y + CUT_HEIGHT), s.box.max.z)) : s.box
        if (ray.ray.intersectBox(box, hit)) {
          const d = hit.distanceTo(ray.ray.origin)
          if (d < bestD) {
            bestD = d
            best = s.gid
          }
        }
      }
      return best
    }

    /** куда смотрит указатель на прогулке: пол (туда можно пойти) или стена */
    const walkAim = (clientX: number, clientY: number) => {
      if (!walk || !gridState) return null
      setRay(clientX, clientY)
      const res = gridState.grid.march(camera.position, ray.ray.direction, 40)
      return res?.kind === 'floor' ? res.point : null
    }

    let down: { x: number; y: number; t: number; lx: number; ly: number } | null = null
    let moveFrame = 0
    const onDown = (e: PointerEvent) => {
      down = { x: e.clientX, y: e.clientY, t: performance.now(), lx: e.clientX, ly: e.clientY }
      if (walk) renderer.domElement.setPointerCapture(e.pointerId)
    }
    const onUp = (e: PointerEvent) => {
      if (!down) return
      const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y)
      down = null
      if (walk) {
        if (renderer.domElement.hasPointerCapture(e.pointerId)) renderer.domElement.releasePointerCapture(e.pointerId)
        if (moved > 6 || walkTween) return
        // нажали на пол — идём туда
        const p = walkAim(e.clientX, e.clientY)
        if (p) {
          walk.target = { x: p.x, z: p.z }
          showDisc(p)
        }
        request()
        return
      }
      if (moved > 6) return
      if (latest.current.placing) {
        walkRef?.current?.place(e.clientX, e.clientY)
        return
      }
      const gid = pick(e.clientX, e.clientY)
      if (gid) latest.current.onSelect(gid)
    }
    const onMove = (e: PointerEvent) => {
      if (walk) {
        if (down) {
          // «тянем мир»: потянули вправо — повернулись влево, как в панорамах Google
          const k = ((camera.fov * Math.PI) / 180) / (el.clientHeight || 1)
          walk.look((e.clientX - down.lx) * k, (e.clientY - down.ly) * k)
          down.lx = e.clientX
          down.ly = e.clientY
          if (!walkTween) walk.apply()
          request()
          return
        }
        if (e.pointerType !== 'mouse') return
        if (moveFrame) cancelAnimationFrame(moveFrame)
        const { clientX, clientY } = e
        moveFrame = requestAnimationFrame(() => {
          moveFrame = 0
          if (!walk || walk.target) return
          const p = walkAim(clientX, clientY)
          setAim(!!p)
          showDisc(p)
        })
        return
      }
      if (latest.current.placing) {
        if (moveFrame) cancelAnimationFrame(moveFrame)
        const { clientX, clientY } = e
        moveFrame = requestAnimationFrame(() => {
          moveFrame = 0
          walkRef?.current?.preview(clientX, clientY)
        })
        return
      }
      if (e.pointerType !== 'mouse' || down) return
      if (moveFrame) cancelAnimationFrame(moveFrame)
      const { clientX, clientY } = e
      moveFrame = requestAnimationFrame(() => {
        moveFrame = 0
        const gid = pick(clientX, clientY)
        if (gid !== latest.current.hover) {
          latest.current.hover = gid
          setState(latest.current.floors, latest.current.selected, gid)
        }
        const r = el.getBoundingClientRect()
        setHover(gid ? { gid, x: clientX - r.left, y: clientY - r.top } : null)
      })
    }
    const onLeave = () => {
      if (walk) {
        if (!walk.target) showDisc(null)
        return
      }
      if (latest.current.placing) showDisc(null)
      latest.current.hover = null
      setHover(null)
      setState(latest.current.floors, latest.current.selected, null)
    }
    // колёсико на прогулке — приблизить взгляд (угол обзора), а не лететь сквозь стены
    const onWheel = (e: WheelEvent) => {
      if (!walk) return
      e.preventDefault()
      camera.fov = Math.max(30, Math.min(85, camera.fov + e.deltaY * 0.03))
      camera.updateProjectionMatrix()
      request()
    }
    const WALK_KEYS = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ', 'KeyE', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'ShiftLeft', 'ShiftRight'])
    const onKeyDown = (e: KeyboardEvent) => {
      if (!walk) return
      if (e.ctrlKey || e.metaKey || e.altKey) return
      const t = e.target as HTMLElement | null
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return
      if (document.querySelector('[role=dialog]')) return
      if (e.key === 'Escape') {
        e.preventDefault()
        exitWalk()
        return
      }
      if (!WALK_KEYS.has(e.code)) return
      e.preventDefault()
      walk.keys.add(e.code)
      showDisc(null)
      request()
    }
    const onKeyUp = (e: KeyboardEvent) => {
      walk?.keys.delete(e.code)
    }
    const onBlur = () => walk?.keys.clear()
    renderer.domElement.addEventListener('pointerdown', onDown)
    renderer.domElement.addEventListener('pointerup', onUp)
    renderer.domElement.addEventListener('pointermove', onMove)
    renderer.domElement.addEventListener('pointerleave', onLeave)
    renderer.domElement.addEventListener('wheel', onWheel, { passive: false })
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('keyup', onKeyUp)
    window.addEventListener('blur', onBlur)

    return () => {
      disposed = true
      const wasWalking = !!walk
      walk = null
      api.current = null
      if (handleRef) handleRef.current = null
      if (frame) cancelAnimationFrame(frame)
      ro.disconnect()
      controls.dispose()
      renderer.domElement.removeEventListener('pointerdown', onDown)
      renderer.domElement.removeEventListener('pointerup', onUp)
      renderer.domElement.removeEventListener('pointermove', onMove)
      renderer.domElement.removeEventListener('pointerleave', onLeave)
      renderer.domElement.removeEventListener('wheel', onWheel)
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('keyup', onKeyUp)
      window.removeEventListener('blur', onBlur)
      if (wasWalking) live.onWalkChange?.(false)
      scene.traverse((o) => {
        const mesh = o as THREE.Mesh
        if (mesh.isMesh) {
          mesh.geometry.dispose()
          ;(mesh.material as THREE.Material).dispose()
        }
      })
      renderer.dispose()
      renderer.domElement.remove()
    }
    // модель пересоздаётся только при смене файла; остальное — через api.current
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [buffer])

  useEffect(() => {
    api.current?.setState(floors, selected, latest.current.hover)
  }, [floors, selected])
  useEffect(() => {
    api.current?.focus(selected)
  }, [selected])

  const hoverLabel = hover ? floors.find((f) => f.gid === hover.gid)?.label : undefined
  const walkLabel = walkView ? (floors.find((f) => f.gid === walkView.gid)?.label ?? walkView.name) : undefined
  return (
    <div
      ref={host}
      className="relative size-full select-none overflow-hidden"
      style={{ cursor: walkView ? (aim ? 'pointer' : 'grab') : placing ? 'crosshair' : hover ? 'pointer' : 'grab' }}
    >
      {hover && hoverLabel && !walkView && (
        <div
          className="pointer-events-none absolute z-10 rounded-md bg-foreground px-2 py-1 text-xs font-medium whitespace-nowrap text-background shadow"
          style={{ left: hover.x + 14, top: hover.y + 10 }}
        >
          {hoverLabel}
        </div>
      )}
      {walkView && (
        <>
          <div className="absolute left-3 top-3 z-10 flex items-center gap-2">
            <span className="flex h-9 items-center gap-1.5 rounded-full bg-background/90 px-3 text-sm font-medium shadow">
              <PersonStanding className="size-4 text-primary" aria-hidden />
              {walkLabel}
            </span>
            <button
              type="button"
              onClick={() => api.current?.exit()}
              className="flex h-9 items-center gap-1.5 rounded-full bg-background/90 px-3 text-sm font-medium shadow outline-none hover:bg-background focus-visible:ring-2 focus-visible:ring-ring"
            >
              <LogOut className="size-4" aria-hidden />
              {tr('Выйти')}
              <kbd className="rounded border px-1 text-[10px] text-muted-foreground max-sm:hidden">Esc</kbd>
            </button>
          </div>
          <MiniMap plan={walkView.plan} marker={marker} onPick={(x, z) => api.current?.teleport(x, z)} />
          <p className="pointer-events-none absolute bottom-3 left-1/2 z-10 -translate-x-1/2 rounded-full bg-background/85 px-3 py-1 text-center text-xs text-muted-foreground shadow-sm max-md:hidden">
            {tr('Тяните мышью — осмотреться · W A S D или стрелки — идти · Shift — быстрее · нажмите на пол — перейти туда')}
          </p>
        </>
      )}
      {failed && <p className="absolute inset-0 grid place-items-center text-sm text-destructive">{tr('Не удалось открыть файл модели')}</p>}
    </div>
  )
}

/** Мини-карта этажа: план из сетки проходимости, человечек со взглядом; нажатие — перейти в точку */
function MiniMap({ plan, marker, onPick }: { plan: WalkPlan; marker: MutableRefObject<HTMLCanvasElement | null>; onPick: (x: number, z: number) => void }) {
  const base = useRef<HTMLCanvasElement>(null)
  const scale = Math.min(220 / plan.canvas.width, 170 / plan.canvas.height)
  const w = Math.max(60, Math.round(plan.canvas.width * scale))
  const h = Math.max(40, Math.round(plan.canvas.height * scale))
  useEffect(() => {
    const c = base.current
    if (!c) return
    const dpr = window.devicePixelRatio || 1
    c.width = Math.round(w * dpr)
    c.height = Math.round(h * dpr)
    const ctx = c.getContext('2d')
    if (!ctx) return
    ctx.imageSmoothingEnabled = true
    ctx.drawImage(plan.canvas, 0, 0, c.width, c.height)
  }, [plan, w, h])
  return (
    <div
      className="absolute bottom-3 left-3 z-10 overflow-hidden rounded-lg border bg-background/90 shadow"
      style={{ width: w, height: h }}
      role="img"
      aria-label={tr('План этажа: где вы стоите и куда смотрите')}
      onPointerDown={(e) => {
        const r = e.currentTarget.getBoundingClientRect()
        const s = plan.canvas.width / r.width
        onPick(plan.x0 + (e.clientX - r.left) * s * plan.cell, plan.z0 + (e.clientY - r.top) * s * plan.cell)
      }}
      title={tr('Нажмите на план — перейти в это место')}
    >
      <canvas ref={base} className="absolute inset-0 size-full" />
      <canvas ref={marker} className="pointer-events-none absolute inset-0 size-full" />
    </div>
  )
}
