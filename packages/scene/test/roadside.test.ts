import { InstancedMesh, Matrix4, Mesh, Points, Vector3 } from 'three'
import { expect, test } from 'vitest'
import { makeGround, makeSnowbanks } from '../src/ground.js'
import { makePeople } from '../src/people.js'
import { makeProps } from '../src/props.js'
import { emptyPlace, type Glow } from '../src/types.js'
import { World } from '../src/world.js'

function block() {
  const data = emptyPlace()
  data.roads.push({
    cls: 'tertiary',
    a: 1,
    b: 2,
    w: 10,
    lanes: 4,
    oneway: false,
    pts: [
      [-50, 0],
      [50, 0],
    ],
  })
  data.nodes.push({ kind: 'crossing', p: [0, 0] })
  data.areas.push({
    kind: 'park',
    ring: [
      [0, 30],
      [15, 30],
      [15, 45],
      [0, 45],
    ],
  })
  return data
}

test('crosswalk paint spans the carriageway and interrupts the center line and both snowbanks', () => {
  const data = block()
  data.nodes.push({ kind: 'crossing', p: [0, 1] })
  const world = new World(data)
  const ground = makeGround(world, [])
  const layer = (order: number) =>
    (ground.children.find((m) => m.renderOrder === order) as Mesh).geometry.attributes.position
  const white = layer(-43)
  const stripes = Array.from({ length: white.count }, (_, i) => new Vector3().fromBufferAttribute(white, i)).filter(
    (v) => Math.abs(v.x) < 2.2,
  )
  expect(stripes).toHaveLength(10 * 6)
  expect(Math.min(...stripes.map((v) => v.z))).toBeCloseTo(-4.775)
  expect(Math.max(...stripes.map((v) => v.z))).toBeCloseTo(4.775)
  const yellow = layer(-42)
  expect(yellow.count).toBeGreaterThan(0)
  for (let i = 0; i < yellow.count; i++) expect(Math.abs(yellow.getX(i))).toBeGreaterThan(3.9)
  const banks = makeSnowbanks(world).geometry.attributes.position
  const sides = new Set<number>()
  for (let i = 0; i < banks.count; i++) {
    expect(Math.abs(banks.getX(i))).toBeGreaterThanOrEqual(6)
    sides.add(Math.sign(banks.getZ(i)))
  }
  expect(sides).toEqual(new Set([-1, 1]))
})

test('light falls inward from roadside lamps and tree chunks can be culled and restored', () => {
  const world = new World(block())
  const glows: Glow[] = []
  const { group, count, cull } = makeProps(world, glows)
  expect(count.lamps).toBe(8)
  expect(glows).toHaveLength(count.lamps)
  for (const g of glows) expect(Math.abs(g.z)).toBeCloseTo(3.8)
  const glow = makeGround(world, glows).children.find((m) => m.renderOrder === -40) as Mesh
  expect(glow.geometry.attributes.position.count).toBe(glows.length * 6)
  expect(glow.geometry.attributes.color.getX(0)).toBeCloseTo(glows[0].k)
  const trees = group.children.filter((m): m is InstancedMesh => m instanceof InstancedMesh && m.frustumCulled)
  expect(trees.reduce((n, m) => n + m.count, 0)).toBe(count.trees)
  expect(count.trees).toBeGreaterThan(0)
  const bulbs = group.children.find((m) => m instanceof Points)!
  expect(bulbs.geometry.attributes.position.count).toBeGreaterThan(0)
  cull(500, 500, 100)
  expect(trees.every((m) => !m.visible)).toBe(true)
  cull(0, 0, 100)
  expect(trees.every((m) => m.visible)).toBe(true)
})

test('pedestrians stay on the sidewalks and turn back at both ends of the road', () => {
  const { group, update } = makePeople(new World(block()), 12)
  const [body, head] = group.children as InstancedMesh[]
  expect(body.count).toBe(12)
  update(100, 100)
  const endpoints = Array.from({ length: body.count }, (_, i) => {
    const m = new Matrix4()
    body.getMatrixAt(i, m)
    const p = new Vector3().setFromMatrixPosition(m)
    expect(Math.abs(p.x)).toBeCloseTo(49.9)
    expect(Math.abs(p.z)).toBeGreaterThan(7)
    return p.x
  })
  expect(new Set(endpoints.map(Math.sign)).size).toBe(2)
  update(101, 1)
  expect(body.instanceMatrix.array).toEqual(head.instanceMatrix.array)
  endpoints.forEach((x, i) => {
    const m = new Matrix4()
    body.getMatrixAt(i, m)
    const distance = Math.abs(x) - Math.abs(m.elements[12])
    expect(distance).toBeGreaterThanOrEqual(0.9)
    expect(distance).toBeLessThanOrEqual(1.5)
  })
})

test('motorway links have no walking routes', () => {
  const data = block()
  data.roads[0].cls = 'motorway_link'
  const { group } = makePeople(new World(data), 12)
  expect(group.children.every((m) => m instanceof InstancedMesh && m.count === 0)).toBe(true)
})
