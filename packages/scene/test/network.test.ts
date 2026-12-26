import { expect, test } from 'vitest'
import { Network } from '../src/network.js'
import { emptyPlace, type Road, type P2 } from '../src/types.js'
import { World, walk, length, rng } from '../src/world.js'

function road(a: number, b: number, pts: P2[], oneway = false): Road {
  return { cls: 'street', a, b, pts, lanes: 2, w: 6.6, oneway }
}
const straight = road(1, 2, [
  [0, 0],
  [10, 0],
])
const network = (...roads: Road[]) => new Network({ ...emptyPlace(), roads })

test('builds reverse lanes without mutating the map', () => {
  const net = network(straight)
  expect(net.edges.map((e) => [e.to, e.total, e.lanes])).toEqual([
    [2, 10, 1],
    [1, 10, 1],
  ])
  expect(net.edges[1]!.pts).toEqual([
    [10, 0],
    [0, 0],
  ])
  expect(straight.pts).toEqual([
    [0, 0],
    [10, 0],
  ])
  expect(net.pick(net.edges[0]!, () => 0)).toBeNull()
})

test('skips roads below one metre and keeps single-direction lanes', () => {
  const net = network(
    road(0, 1, [
      [0, 0],
      [0.99, 0],
    ]),
    road(
      1,
      2,
      [
        [0, 0],
        [1, 0],
      ],
      true,
    ),
  )
  expect(net.edges).toHaveLength(1)
  expect(net.edges[0]).toMatchObject({ lanes: 2, total: 1, to: 2 })
})

test('continues straight or takes a turn without making a U-turn', () => {
  const right = road(2, 3, [
    [10, 0],
    [10, 5],
  ])
  const next = road(2, 4, [
    [10, 0],
    [15, 0],
  ])
  const back = road(2, 5, [
    [10, 0],
    [0, 1],
  ])
  const net = network(straight, right, next, back)
  expect(net.pick(net.edges[0]!, () => 0)?.r).toBe(next)
  expect(net.pick(net.edges[0]!, () => 0.99)?.r).toBe(right)
  const dead = network(straight, back)
  expect(dead.pick(dead.edges[0]!, () => 0)).toBeNull()
})

test('positions vehicles on opposite sides and clamps unavailable lanes', () => {
  const net = network(straight)
  const out = { x: 0 }
  expect(net.spot(net.edges[0]!, 4, 10, out)).toBe(out)
  expect(out).toMatchObject({ x: 4, z: 1.5, dx: 1, dz: 0 })
  expect(net.spot(net.edges[1]!, 6, 0, {})).toMatchObject({ x: 4, z: -1.5, dx: -1, dz: 0 })
})

test('follows corners and offsets one-way lanes around the center', () => {
  const net = network(
    road(
      1,
      2,
      [
        [0, 0],
        [10, 0],
        [10, 8],
      ],
      true,
    ),
  )
  const edge = net.edges[0]!
  expect(net.spot(edge, 13, 0, {})).toEqual({ x: 11.5, z: 3, dx: 0, dz: 1 })
  expect(net.spot(edge, 13, 1, {})).toEqual({ x: 8.5, z: 3, dx: 0, dz: 1 })
})

test('walks repeated vertices once and carries the interval across corners', () => {
  const path: P2[] = [
    [0, 0],
    [0, 0],
    [3, 0],
    [3, 4],
  ]
  const points: number[][] = []
  walk(path, 2, (...p) => points.push(p), 1)
  expect(length(path)).toBe(7)
  expect(points).toEqual([
    [1, 0, 1, 0, 1],
    [3, 0, 1, 0, 3],
    [3, 2, 0, 1, 5],
    [3, 4, 0, 1, 7],
  ])
})

test('looks across grid boundaries and respects the segment filter', () => {
  const parallel = road(3, 4, [
    [0, -24],
    [10, -24],
  ])
  const world = new World({ ...emptyPlace(), roads: [parallel, straight] })
  expect(world.road(5, -25).d).toBeCloseTo(-2.3)
  expect(world.road(5, -23).seg?.road).toBe(parallel)
  expect(world.road(5, -23, (s) => s.road === parallel).seg?.road).toBe(straight)
  expect(world.road(5, -24 + 3.3).d).toBeCloseTo(0)
})

test('replays traffic from a seed without sharing random state', () => {
  const a = rng(12),
    b = rng(12),
    c = rng(13)
  const sample = Array.from({ length: 50 }, a)
  expect(sample).toEqual(Array.from({ length: 50 }, b))
  expect(sample).not.toEqual(Array.from({ length: 50 }, c))
  expect(sample.every((v) => v >= 0 && v < 1)).toBe(true)
})
