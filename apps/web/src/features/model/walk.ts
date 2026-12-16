import * as THREE from 'three'

/**
 * Прогулка по этажу «от первого лица» (как человечек в Google Street View).
 *
 * Вместо проверки столкновений с миллионами треугольников строим по этажу «карту проходимости» — сетку клеток
 * по 15 см в плане. В каждой клетке храним:
 *  - высоты пола (верхние грани плит, покрытий и ступеней) — по ним человек идёт, поднимается и спускается по лестнице;
 *  - вертикальные отрезки «твёрдого» (стены, колонны, окна, перила, мебель, края плит), чтобы понять,
 *    упирается ли тело в препятствие на уровне от колен до головы.
 * Двери не твёрдые: дверной проём проходим. Сетка строится для нескольких соседних этажей сразу и пересобирается,
 * когда человек поднимается или спускается на другой этаж.
 */

/** размер клетки сетки, м */
export const CELL = 0.15
/** высота глаз над полом, м */
export const EYE = 1.6
/** самая высокая ступень или порог, на которые человек шагает без лестницы, м */
export const STEP = 0.45
/** ниже этого — уже край или проём: туда не шагаем, чтобы не упасть в шахту, м */
export const DROP = 0.6
/** до какой высоты над полом тело упирается в препятствия, м (проём двери — 2,1 м, балки под потолком не мешают) */
export const HEAD = 1.75
/** «толщина» человека: ближе к стене не подойти, м */
export const RADIUS = 0.22

export type WalkRole = 'ground' | 'solid' | 'none'

/** Как вид элемента участвует в прогулке: плиты и лестницы — пол и препятствие сразу, двери и зоны — никак */
export function rolesOf(category: string): { ground: boolean; solid: boolean } {
  if (category === 'door' || category === 'space') return { ground: false, solid: false }
  if (category === 'slab' || category === 'stair') return { ground: true, solid: true }
  return { ground: false, solid: true }
}

// буферы отсечения многоугольника (x, y, z подряд): треугольник после 4 отсечений — не больше 7 вершин
const bufA = new Float64Array(48)
const bufB = new Float64Array(48)
const bufC = new Float64Array(48)
const bufD = new Float64Array(48)

/** Отсечение выпуклого многоугольника полуплоскостью «координата axis ≥ v» (или ≤ v) — Сазерленд–Ходжмен */
function clip(src: Float64Array, n: number, axis: number, v: number, above: boolean, dst: Float64Array): number {
  let m = 0
  for (let i = 0; i < n; i++) {
    const j = i + 1 === n ? 0 : i + 1
    const a = src[i * 3 + axis] - v
    const b = src[j * 3 + axis] - v
    const inA = above ? a >= 0 : a <= 0
    const inB = above ? b >= 0 : b <= 0
    if (inA) {
      dst[m * 3] = src[i * 3]
      dst[m * 3 + 1] = src[i * 3 + 1]
      dst[m * 3 + 2] = src[i * 3 + 2]
      m++
    }
    if (inA !== inB) {
      const t = a / (a - b)
      dst[m * 3] = src[i * 3] + (src[j * 3] - src[i * 3]) * t
      dst[m * 3 + 1] = src[i * 3 + 1] + (src[j * 3 + 1] - src[i * 3 + 1]) * t
      dst[m * 3 + 2] = src[i * 3 + 2] + (src[j * 3 + 2] - src[i * 3 + 2]) * t
      m++
    }
  }
  return m
}

export class WalkGrid {
  readonly x0: number
  readonly z0: number
  readonly cols: number
  readonly rows: number
  /** высоты пола в клетке, по убыванию */
  private ground = new Map<number, number[]>()
  /** отрезки твёрдого по высоте: [низ, верх, низ, верх…], по возрастанию */
  private solid = new Map<number, number[]>()

  /** по высоте берём только то, что может касаться человека на этом этаже: ниже и выше — пропускаем */
  private readonly yMin: number
  private readonly yMax: number

  constructor(box: THREE.Box3, yMin = -Infinity, yMax = Infinity) {
    this.yMin = yMin
    this.yMax = yMax
    this.x0 = box.min.x - 1
    this.z0 = box.min.z - 1
    this.cols = Math.max(1, Math.ceil((box.max.x - box.min.x + 2) / CELL))
    this.rows = Math.max(1, Math.ceil((box.max.z - box.min.z + 2) / CELL))
  }

  key(x: number, z: number): number {
    const ix = Math.floor((x - this.x0) / CELL)
    const iz = Math.floor((z - this.z0) / CELL)
    if (ix < 0 || iz < 0 || ix >= this.cols || iz >= this.rows) return -1
    return iz * this.cols + ix
  }

  /** Разложить треугольники меша по клеткам: где он пол, где препятствие */
  addMesh(mesh: THREE.Mesh, roles: { ground: boolean; solid: boolean }) {
    if (!roles.ground && !roles.solid) return
    const pos = mesh.geometry.getAttribute('position')
    if (!pos) return
    mesh.updateWorldMatrix(true, false)
    const m = mesh.matrixWorld
    // переводим вершины в мир один раз (позиции в модели квантованы, getX сам их раскрывает)
    const world = new Float32Array(pos.count * 3)
    const v = new THREE.Vector3()
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(m)
      world[i * 3] = v.x
      world[i * 3 + 1] = v.y
      world[i * 3 + 2] = v.z
    }
    const index = mesh.geometry.getIndex()
    const count = index ? index.count : pos.count
    for (let t = 0; t + 2 < count; t += 3) {
      const a = index ? index.getX(t) : t
      const b = index ? index.getX(t + 1) : t + 1
      const c = index ? index.getX(t + 2) : t + 2
      this.addTriangle(world, a, b, c, roles)
    }
  }

  private addTriangle(w: Float32Array, a: number, b: number, c: number, roles: { ground: boolean; solid: boolean }) {
    const ax = w[a * 3], ay = w[a * 3 + 1], az = w[a * 3 + 2]
    const bx = w[b * 3], by = w[b * 3 + 1], bz = w[b * 3 + 2]
    const cx = w[c * 3], cy = w[c * 3 + 1], cz = w[c * 3 + 2]
    if (Math.max(ay, by, cy) < this.yMin || Math.min(ay, by, cy) > this.yMax) return
    // нормаль: пол — только грани, смотрящие вверх
    const ux = bx - ax, uy = by - ay, uz = bz - az
    const vx = cx - ax, vy = cy - ay, vz = cz - az
    const nx = uy * vz - uz * vy
    const ny = uz * vx - ux * vz
    const nz = ux * vy - uy * vx
    const len = Math.hypot(nx, ny, nz)
    if (len < 1e-9) return
    const up = Math.abs(ny / len) > 0.6
    const isGround = roles.ground && up
    if (!isGround && !roles.solid) return
    const flat = Math.abs(ay - by) < 0.003 && Math.abs(ay - cy) < 0.003

    const minZ = Math.min(az, bz, cz)
    const maxZ = Math.max(az, bz, cz)
    const iz0 = Math.max(0, Math.floor((minZ - this.z0) / CELL))
    const iz1 = Math.min(this.rows - 1, Math.floor((maxZ - this.z0) / CELL))
    if (iz0 > iz1) return
    const minX = Math.min(ax, bx, cx)
    const maxX = Math.max(ax, bx, cx)
    if (maxX < this.x0 || minX > this.x0 + this.cols * CELL) return

    bufA[0] = ax; bufA[1] = ay; bufA[2] = az
    bufA[3] = bx; bufA[4] = by; bufA[5] = bz
    bufA[6] = cx; bufA[7] = cy; bufA[8] = cz
    for (let iz = iz0; iz <= iz1; iz++) {
      const z0 = this.z0 + iz * CELL
      // полоса клеток по z: отсекаем треугольник и узнаём, какие клетки по x он задевает
      let n = clip(bufA, 3, 2, z0, true, bufB)
      if (n < 1) continue
      n = clip(bufB, n, 2, z0 + CELL, false, bufC)
      if (n < 1) continue
      let sx0 = Infinity
      let sx1 = -Infinity
      for (let i = 0; i < n; i++) {
        sx0 = Math.min(sx0, bufC[i * 3])
        sx1 = Math.max(sx1, bufC[i * 3])
      }
      const ix0 = Math.max(0, Math.floor((sx0 - this.x0) / CELL))
      const ix1 = Math.min(this.cols - 1, Math.floor((sx1 - this.x0) / CELL))
      for (let ix = ix0; ix <= ix1; ix++) {
        const key = iz * this.cols + ix
        let lo: number
        let hi: number
        if (flat) {
          lo = hi = ay
        } else {
          // высота треугольника именно в этой клетке: наклонная грань (низ марша, скат) даёт только свой кусок
          const x0 = this.x0 + ix * CELL
          let k = clip(bufC, n, 0, x0, true, bufD)
          if (k < 1) continue
          k = clip(bufD, k, 0, x0 + CELL, false, bufB)
          if (k < 1) continue
          lo = Infinity
          hi = -Infinity
          for (let i = 0; i < k; i++) {
            lo = Math.min(lo, bufB[i * 3 + 1])
            hi = Math.max(hi, bufB[i * 3 + 1])
          }
        }
        if (isGround) this.addGround(key, hi)
        if (roles.solid) this.addSolid(key, lo, hi)
      }
    }
  }

  private addGround(key: number, h: number) {
    const list = this.ground.get(key)
    if (!list) {
      this.ground.set(key, [h])
      return
    }
    for (let i = 0; i < list.length; i++) {
      if (Math.abs(list[i] - h) < 0.04) {
        list[i] = Math.max(list[i], h)
        return
      }
    }
    list.push(h)
    list.sort((p, q) => q - p)
  }

  private addSolid(key: number, lo: number, hi: number) {
    const list = this.solid.get(key)
    if (!list) {
      this.solid.set(key, [lo, hi])
      return
    }
    // вливаем отрезок, склеивая соседние (зазор до 10 см — одно препятствие)
    const out: number[] = []
    let l = lo
    let h = hi
    let placed = false
    for (let i = 0; i < list.length; i += 2) {
      const a = list[i]
      const b = list[i + 1]
      if (b < l - 0.1) out.push(a, b)
      else if (a > h + 0.1) {
        if (!placed) {
          out.push(l, h)
          placed = true
        }
        out.push(a, b)
      } else {
        l = Math.min(l, a)
        h = Math.max(h, b)
      }
    }
    if (!placed) out.push(l, h)
    this.solid.set(key, out)
  }

  /** Высоты пола в клетке точки (по убыванию) */
  heightsAt(x: number, z: number): number[] | undefined {
    const k = this.key(x, z)
    return k < 0 ? undefined : this.ground.get(k)
  }

  /** Есть ли в клетке твёрдое на высоте y */
  solidAt(x: number, z: number, y: number): boolean {
    const k = this.key(x, z)
    const list = k < 0 ? undefined : this.solid.get(k)
    if (!list) return false
    for (let i = 0; i < list.length; i += 2) if (y >= list[i] && y <= list[i + 1]) return true
    return false
  }

  private groundIn(key: number, foot: number): number | null {
    const list = key < 0 ? undefined : this.ground.get(key)
    if (!list) return null
    for (const h of list) if (h <= foot + STEP && h >= foot - DROP) return h
    return null
  }

  /**
   * Пол под точкой для человека, у которого ступни сейчас на высоте foot: самая высокая поверхность,
   * на которую можно шагнуть (не выше STEP и не ниже DROP). Если прямо под точкой пола нет — смотрим соседние клетки
   * (под дверным проёмом плиты часто нет, но порог узкий).
   */
  groundAt(x: number, z: number, foot: number): number | null {
    const centre = this.groundIn(this.key(x, z), foot)
    if (centre !== null) return centre
    let best: number | null = null
    for (let dz = -2; dz <= 2; dz++) {
      for (let dx = -2; dx <= 2; dx++) {
        if (!dx && !dz) continue
        const h = this.groundIn(this.key(x + dx * CELL, z + dz * CELL), foot)
        if (h !== null && (best === null || h > best)) best = h
      }
    }
    return best
  }

  /** Упирается ли человек со ступнями на высоте foot в препятствие, если встанет в точку */
  blocked(x: number, z: number, foot: number): boolean {
    const lo = foot + STEP
    const hi = foot + HEAD
    const ix0 = Math.floor((x - RADIUS - this.x0) / CELL)
    const ix1 = Math.floor((x + RADIUS - this.x0) / CELL)
    const iz0 = Math.floor((z - RADIUS - this.z0) / CELL)
    const iz1 = Math.floor((z + RADIUS - this.z0) / CELL)
    for (let iz = iz0; iz <= iz1; iz++) {
      if (iz < 0 || iz >= this.rows) return true
      for (let ix = ix0; ix <= ix1; ix++) {
        if (ix < 0 || ix >= this.cols) return true
        // клетка задевает круг человека?
        const cx = Math.max(this.x0 + ix * CELL, Math.min(x, this.x0 + (ix + 1) * CELL))
        const cz = Math.max(this.z0 + iz * CELL, Math.min(z, this.z0 + (iz + 1) * CELL))
        if ((cx - x) ** 2 + (cz - z) ** 2 > RADIUS * RADIUS) continue
        const list = this.solid.get(iz * this.cols + ix)
        if (!list) continue
        for (let i = 0; i < list.length; i += 2) if (list[i] < hi && list[i + 1] > lo) return true
      }
    }
    return false
  }

  /** Свободное место около точки на этаже с полом на высоте y: сама точка или ближайшая в радиусе 1,5 м */
  findSpot(x: number, z: number, y: number): { x: number; z: number; foot: number } | null {
    const at = (px: number, pz: number) => {
      const h = this.groundAt(px, pz, y)
      return h !== null && !this.blocked(px, pz, h) ? { x: px, z: pz, foot: h } : null
    }
    const here = at(x, z)
    if (here) return here
    for (let r = CELL; r <= 1.5; r += CELL) {
      const steps = Math.max(8, Math.round((2 * Math.PI * r) / CELL))
      for (let i = 0; i < steps; i++) {
        const a = (i / steps) * Math.PI * 2
        const s = at(x + Math.cos(a) * r, z + Math.sin(a) * r)
        if (s) return s
      }
    }
    return null
  }

  /**
   * Луч от глаз: куда он упирается — в пол (туда можно пойти) или в стену. Идём по лучу шагами по 4 см
   * и смотрим клетки сетки, так что ответ совпадает с тем, как человек ходит.
   */
  march(origin: THREE.Vector3, dir: THREE.Vector3, maxDist = 60): { kind: 'floor' | 'wall'; point: THREE.Vector3 } | null {
    const step = 0.04
    let py = origin.y
    for (let d = step; d <= maxDist; d += step) {
      const x = origin.x + dir.x * d
      const y = origin.y + dir.y * d
      const z = origin.z + dir.z * d
      const hs = this.heightsAt(x, z)
      if (hs) {
        for (const h of hs) {
          if (h <= py + 0.001 && h >= y - 0.001) return { kind: 'floor', point: new THREE.Vector3(x, h, z) }
        }
      }
      if (this.solidAt(x, z, y)) return { kind: 'wall', point: new THREE.Vector3(x, y, z) }
      if (this.key(x, z) < 0) return null
      py = y
    }
    return null
  }

  /**
   * План этажа для мини-карты: по пикселю на клетку. Стены (то, во что упирается тело) — тёмные, пол — светлый.
   */
  plan(frame: THREE.Box3, y: number): WalkPlan {
    const x0 = Math.max(this.x0, frame.min.x - 2)
    const z0 = Math.max(this.z0, frame.min.z - 2)
    const w = Math.max(1, Math.min(this.cols, Math.ceil((frame.max.x + 2 - x0) / CELL)))
    const h = Math.max(1, Math.min(this.rows, Math.ceil((frame.max.z + 2 - z0) / CELL)))
    const canvas = document.createElement('canvas')
    canvas.width = w
    canvas.height = h
    const ctx = canvas.getContext('2d')!
    const img = ctx.createImageData(w, h)
    const lo = y + STEP
    const hi = y + HEAD
    for (let j = 0; j < h; j++) {
      for (let i = 0; i < w; i++) {
        const k = this.key(x0 + (i + 0.5) * CELL, z0 + (j + 0.5) * CELL)
        if (k < 0) continue
        const o = (j * w + i) * 4
        const sol = this.solid.get(k)
        let wall = false
        if (sol) for (let s = 0; s < sol.length; s += 2) if (sol[s] < hi && sol[s + 1] > lo) wall = true
        if (wall) {
          img.data[o] = 51
          img.data[o + 1] = 65
          img.data[o + 2] = 85
          img.data[o + 3] = 255
          continue
        }
        const g = this.ground.get(k)
        if (g && g.some((v) => Math.abs(v - y) < 0.6)) {
          img.data[o] = 241
          img.data[o + 1] = 245
          img.data[o + 2] = 249
          img.data[o + 3] = 255
        }
      }
    }
    ctx.putImageData(img, 0, 0)
    return { canvas, x0, z0, cell: CELL }
  }
}

export interface WalkPlan {
  canvas: HTMLCanvasElement
  /** мировые координаты левого верхнего угла плана */
  x0: number
  z0: number
  /** метров на пиксель плана */
  cell: number
}

/** скорость шага, м/с: быстрее настоящей, чтобы этаж в 60 м проходился за полминуты */
const WALK_SPEED = 3
const RUN_SPEED = 8
const TURN_SPEED = 1.9

/** Человечек: положение, взгляд, клавиши и переход «нажал на пол — дошёл туда» */
export class Walker {
  x: number
  z: number
  foot: number
  eyeY: number
  yaw: number
  pitch = 0
  readonly keys = new Set<string>()
  target: { x: number; z: number } | null = null

  private camera: THREE.PerspectiveCamera
  private gridAt: (foot: number) => WalkGrid

  constructor(camera: THREE.PerspectiveCamera, gridAt: (foot: number) => WalkGrid, spot: { x: number; z: number; foot: number }, yaw: number) {
    this.camera = camera
    this.gridAt = gridAt
    this.x = spot.x
    this.z = spot.z
    this.foot = spot.foot
    this.eyeY = spot.foot + EYE
    this.yaw = yaw
  }

  /** точка глаз и поворот камеры для текущего положения */
  pose(pos: THREE.Vector3, quat: THREE.Quaternion) {
    pos.set(this.x, this.eyeY, this.z)
    quat.setFromEuler(new THREE.Euler(this.pitch, this.yaw, 0, 'YXZ'))
  }

  apply() {
    this.camera.position.set(this.x, this.eyeY, this.z)
    this.camera.rotation.set(this.pitch, this.yaw, 0, 'YXZ')
  }

  look(dYaw: number, dPitch: number) {
    this.yaw += dYaw
    this.pitch = Math.max(-1.4, Math.min(1.4, this.pitch + dPitch))
  }

  /** Перейти в точку (с проверкой, что там можно стоять) */
  teleport(spot: { x: number; z: number; foot: number }) {
    this.x = spot.x
    this.z = spot.z
    this.foot = spot.foot
    this.eyeY = spot.foot + EYE
    this.target = null
  }

  /** Один кадр: повороты, шаги, плавный подъём глаз по ступеням. Возвращает true, пока что-то движется. */
  tick(dt: number): boolean {
    const k = this.keys
    const turn = (k.has('ArrowLeft') || k.has('KeyQ') ? 1 : 0) - (k.has('ArrowRight') || k.has('KeyE') ? 1 : 0)
    if (turn) this.yaw += turn * TURN_SPEED * dt
    const fwd = (k.has('KeyW') || k.has('ArrowUp') ? 1 : 0) - (k.has('KeyS') || k.has('ArrowDown') ? 1 : 0)
    const side = (k.has('KeyD') ? 1 : 0) - (k.has('KeyA') ? 1 : 0)
    const run = k.has('ShiftLeft') || k.has('ShiftRight')
    let mx = 0
    let mz = 0
    let speed = run ? RUN_SPEED : WALK_SPEED
    if (fwd || side) {
      this.target = null
      const s = Math.sin(this.yaw)
      const c = Math.cos(this.yaw)
      // вперёд — (−sin, −cos), вправо — (cos, −sin)
      mx = -s * fwd + c * side
      mz = -c * fwd - s * side
    } else if (this.target) {
      mx = this.target.x - this.x
      mz = this.target.z - this.z
      const left = Math.hypot(mx, mz)
      if (left < 0.08) this.target = null
      speed = Math.min(left / Math.max(dt, 1e-3), run ? RUN_SPEED : WALK_SPEED * 1.5)
    }
    let moving = false
    const len = Math.hypot(mx, mz)
    if (len > 1e-6) {
      const dist = speed * dt
      const n = Math.max(1, Math.ceil(dist / 0.06))
      const sx = ((mx / len) * dist) / n
      const sz = ((mz / len) * dist) / n
      for (let i = 0; i < n; i++) {
        if (!this.step(sx, sz)) {
          this.target = null
          break
        }
        moving = true
      }
    }
    const eye = this.foot + EYE
    const diff = eye - this.eyeY
    this.eyeY = Math.abs(diff) < 0.004 ? eye : this.eyeY + diff * Math.min(1, dt * 12)
    this.apply()
    return moving || !!turn || !!fwd || !!side || !!this.target || Math.abs(diff) >= 0.004
  }

  private step(dx: number, dz: number): boolean {
    if (this.moveTo(this.x + dx, this.z + dz)) return true
    // упёрлись — скользим вдоль стены
    if (Math.abs(dx) > 1e-6 && this.moveTo(this.x + dx, this.z)) return true
    if (Math.abs(dz) > 1e-6 && this.moveTo(this.x, this.z + dz)) return true
    return false
  }

  private moveTo(nx: number, nz: number): boolean {
    const grid = this.gridAt(this.foot)
    const h = grid.groundAt(nx, nz, this.foot)
    if (h === null || grid.blocked(nx, nz, h)) return false
    this.x = nx
    this.z = nz
    this.foot = h
    return true
  }
}
