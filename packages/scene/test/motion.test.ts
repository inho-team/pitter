import { expect, test } from 'vitest'
import { Network } from '../src/network.js'
import { Ride } from '../src/ride.js'
import { makeTraffic } from '../src/traffic.js'
import { World } from '../src/world.js'
import { emptyPlace, type Building, type PlaceData, type Road } from '../src/types.js'

const road: Road = {
  a: 1,
  b: 2,
  w: 7,
  lanes: 2,
  oneway: true,
  cls: 'primary',
  pts: [
    [-120, 0],
    [120, 0],
  ],
}
const house: Building = {
  type: 'shop',
  ring: [
    [-5, 8],
    [5, 8],
    [5, 30],
    [-5, 30],
  ],
  holes: [
    [
      [-1, 11],
      [1, 11],
      [1, 19],
      [-1, 19],
    ],
  ],
  h: 4,
  guessed: false,
}
const place: PlaceData = { ...emptyPlace(), roads: [road], buildings: [house] }
function rider() {
  return new Ride(new World(place), new Network(place), () => [])
}

test('building queries account for courtyards, roofs and neighboring grid cells', () => {
  const roof = { ...house, type: 'roof', holes: [] }
  const world = new World({ ...place, buildings: [roof, house] })
  expect(world.boxes.get(house)).toEqual([-5, 8, 5, 30])
  expect(world.house(0, 12)).toBeNull()
  expect(world.house(0, 24)).toBe(house)
  expect(world.house(-4, 23.99)).toBe(house)
  expect(world.blocked(5.5, 27, 0.4)).toBe(false)
  expect(world.blocked(5.5, 27, 0.6)).toBe(true)
  expect(world.blocked(0, 15, 0.5)).toBe(false)
  expect(world.blocked(0, 15, 1.5)).toBe(true)
})

test('only crossing markers count and both coordinates must fall within the radius', () => {
  const world = new World({
    ...place,
    nodes: [
      { kind: 'crossing', p: [1, 2] },
      { kind: 'tree', p: [40, 40] },
    ],
  })
  expect(world.nearCrossing(0, 1, 2)).toBe(true)
  expect(world.nearCrossing(3, 2, 2)).toBe(false)
  expect(world.nearCrossing(1, 0, 2)).toBe(false)
  expect(world.nearCrossing(40, 40, 2)).toBe(false)
})

test('a custom compass heading becomes a camera direction and look does not steer the bike', () => {
  const r = rider()
  r.home({ x: 0, z: 0, heading: 90 })
  expect(r.view.yaw).toBeCloseTo(-Math.PI / 2)
  expect(r.dx).toBeCloseTo(1)
  expect(r.dz).toBeCloseTo(0)
  r.turn(10000, -10000)
  expect(r.view.yaw).toBeCloseTo(-Math.PI / 2 - 2.6)
  expect(r.view.pitch).toBeCloseTo(0.9)
  r.step(0.1, new Set(['KeyW']), true)
  expect(r.dx).toBeCloseTo(1)
  expect(r.x).toBeGreaterThan(0)
  expect(r.z).toBeCloseTo(0)
})

test('switching to flight stops automatic control and preserves the looking direction', () => {
  const r = rider()
  r.home()
  r.setAuto(true)
  expect(r.auto).toBe(true)
  r.step(0.1, new Set(), false)
  r.turn(10, 20)
  const yaw = r.view.yaw
  r.setDrone(true)
  expect(r.view.yaw).toBeCloseTo(yaw)
  expect(r.auto).toBe(false)
  expect(r.view.y).toBeGreaterThanOrEqual(38)
  expect(r.v).toBe(0)
  r.setAuto(true)
  expect(r.view.drone).toBe(false)
  expect(r.auto).toBe(true)
})

test('restoring a view resets speed and clamps the camera pitch', () => {
  const r = rider()
  r.home()
  r.setAuto(true)
  r.step(0.25, new Set(), false)
  const saved = { x: 10, z: 0, y: 120, yaw: 1, pitch: -3, drone: true }
  r.put(saved)
  expect(r.view).toEqual({ ...saved, pitch: -1.35 })
  expect(r.v).toBe(0)
  expect(r.auto).toBe(false)
  r.put({ ...saved, drone: false })
  expect(r.view.y).toBeLessThan(2)
  expect(saved.pitch).toBe(-3)
})

test('flight stays within altitude and map limits', () => {
  const r = rider()
  r.put({ x: 0, y: 319, z: 0, yaw: 0, pitch: 0, drone: true })
  const forward = new Set(['KeyE', 'KeyW'])
  for (let i = 0; i < 300; i++) r.step(0.1, forward, false)
  expect(r.view.y).toBe(320)
  expect(r.view.z).toBe(-place.radius - 150)
  for (let i = 0; i < 300; i++) r.step(0.1, new Set(['KeyQ', 'KeyS']), false)
  expect(r.view.y).toBe(1)
  expect(r.view.z).toBe(place.radius + 150)
})

test('landing on a roof moves the bicycle onto the road outside the building', () => {
  const r = rider()
  const world = new World(place)
  r.put({ x: 3, z: 20, y: 45, yaw: 0, pitch: 0, drone: true })
  expect(world.blocked(r.x, r.z)).toBe(true)
  r.setDrone(false)
  expect(world.blocked(r.x, r.z)).toBe(false)
  expect(world.road(r.x, r.z).d).toBeLessThan(0)
})

test('only long nearby main roads spawn cars', () => {
  const roads: Road[] = [
    { ...road, cls: 'residential' },
    { ...road, cls: 'unclassified' },
    {
      ...road,
      pts: [
        [0, 0],
        [25, 0],
      ],
    },
    {
      ...road,
      pts: [
        [521, 0],
        [600, 0],
      ],
    },
  ]
  const traffic = makeTraffic(new Network({ ...place, roads }), 10)
  expect(traffic.cars).toHaveLength(0)
  expect(() => traffic.update(1 / 60, null)).not.toThrow()
})

test('traffic is reproducible, initially separated, and follows bounded speeds', () => {
  const net = new Network(place)
  const a = makeTraffic(net, 15)
  const b = makeTraffic(net, 15)
  expect(a.cars.length).toBeGreaterThan(1)
  expect(a.cars).toEqual(b.cars)
  for (const [i, c] of a.cars.entries()) {
    for (const other of a.cars.slice(i + 1)) expect(Math.hypot(c.x - other.x, c.z - other.z)).toBeGreaterThanOrEqual(14)
  }
  for (let i = 0; i < 300; i++) {
    a.update(0.1, null)
    b.update(0.1, null)
  }
  expect(a.cars).toEqual(b.cars)
  for (const c of a.cars) {
    expect(c.v).toBeGreaterThanOrEqual(0)
    expect(c.v).toBeLessThanOrEqual(c.max)
    expect(c.at).toBeGreaterThanOrEqual(0)
    expect(c.at).toBeLessThanOrEqual(c.e.total)
    expect(Math.hypot(c.dx, c.dz)).toBeCloseTo(1)
  }
})

test('traffic brakes for a bicycle ahead but ignores a bicycle behind', () => {
  const net = new Network(place)
  const t = makeTraffic(net, 1)
  const c = t.cars[0]!
  const start = c.v
  t.update(0.1, { x: c.x + 3, z: c.z, dx: c.dx, dz: c.dz, len: 2 })
  expect(c.v).toBeLessThan(start)
  const slower = c.v
  t.update(0.1, { x: c.x - 3, z: c.z, dx: c.dx, dz: c.dz, len: 2 })
  expect(c.v).toBeGreaterThan(slower)
})
