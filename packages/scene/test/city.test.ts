import { InstancedMesh, Matrix4, Vector3 } from 'three'
import { expect, test } from 'vitest'
import { makeBuildings } from '../src/buildings.js'
import { makeSnow } from '../src/snow.js'
import { makeStreet } from '../src/street.js'
import { emptyPlace, type Glow, type Road } from '../src/types.js'
import { World } from '../src/world.js'

const street: Road = {
  cls: 'tertiary',
  w: 10,
  lanes: 4,
  oneway: false,
  a: 1,
  b: 2,
  pts: [
    [-50, 0],
    [50, 0],
  ],
}

test('only exterior walls carry signs and the roof leaves the courtyard open', () => {
  const data = emptyPlace()
  data.buildings.push({
    type: 'office',
    h: 18,
    guessed: false,
    ring: [
      [0, 0],
      [12, 0],
      [12, 12],
      [0, 12],
    ],
    holes: [
      [
        [4, 4],
        [4, 8],
        [8, 8],
        [8, 4],
      ],
    ],
  })
  const { walls, mesh } = makeBuildings(new World(data))
  expect(walls).toHaveLength(4)
  for (const { a, n, len, b } of walls) {
    expect(len).toBe(12)
    expect((a[0] - 6) * n[0] + (a[1] - 6) * n[2]).toBeCloseTo(6)
    expect(b.shops).toBe(true)
  }
  const { position, normal, aTop, aInfo } = mesh.geometry.attributes
  let area = 0
  const point = (i: number) => new Vector3().fromBufferAttribute(position, i)
  for (let i = 0; i < position.count; i += 3) {
    if (normal.getY(i) !== 1) continue
    expect(aInfo.getY(i)).toBe(9)
    expect(aTop.getX(i)).toBeCloseTo(17.1)
    const a = point(i)
    area +=
      point(i + 1)
        .sub(a)
        .cross(point(i + 2).sub(a)).y / 2
  }
  expect(area).toBeCloseTo(12 * 12 - 4 * 4)
})

test('a residential tower gets rooftop equipment while a free-standing roof has no shop walls', () => {
  const data = emptyPlace()
  data.buildings.push(
    {
      type: 'apartments',
      h: 40,
      guessed: false,
      ring: [
        [0, 0],
        [60, 0],
        [60, 60],
        [0, 60],
      ],
      holes: [],
    },
    {
      type: 'roof',
      h: 5,
      guessed: false,
      ring: [
        [70, 0],
        [80, 0],
        [80, 10],
        [70, 10],
      ],
      holes: [],
    },
  )
  const { mesh, walls } = makeBuildings(new World(data))
  expect(walls).toHaveLength(4)
  expect(walls.every((w) => w.b.type === 'apartments' && !w.b.shops)).toBe(true)
  mesh.geometry.computeBoundingBox()
  expect(mesh.geometry.boundingBox!.max.y).toBeGreaterThan(40)
  expect(mesh.geometry.boundingBox!.max.x).toBe(80)
})

test.each([false, true])('signals follow travel directions and nearby stops share a shelter (oneway=%s)', (oneway) => {
  const data = emptyPlace()
  data.roads.push({ ...street, oneway })
  data.nodes.push(
    { kind: 'traffic_signals', p: [0, 0] },
    { kind: 'traffic_signals', p: [1, 0] },
    { kind: 'bus_stop', p: [20, -4] },
    { kind: 'bus_stop', p: [22, -4] },
  )
  const glows: Glow[] = []
  const { group, count } = makeStreet(new World(data), glows)
  expect(count).toEqual({ signals: oneway ? 1 : 2, stops: 1 })
  expect(glows).toMatchObject([{ x: 20, z: -7.6 }])
  const poles = group.children[0] as InstancedMesh
  expect(poles.count).toBe(count.signals)
  for (let i = 0; i < poles.count; i++) {
    const m = new Matrix4()
    poles.getMatrixAt(i, m)
    const base = new Vector3().setFromMatrixPosition(m)
    expect(base.z).toBeCloseTo(i === 0 ? 6.1 : -6.1)
    expect(Math.abs(new Vector3(0, 5.75, -5.6).applyMatrix4(m).z)).toBeLessThan(street.w / 2)
  }
})

test('snow seeds are stable across quality settings and stay inside the unit volume', () => {
  const seeds = makeSnow(32).geometry.attributes.position
  expect(seeds.count).toBe(32)
  expect(seeds.array.every((v) => v >= 0 && v < 1)).toBe(true)
  expect(seeds.array.slice(0, 12)).toEqual(makeSnow(4).geometry.attributes.position.array)
})
