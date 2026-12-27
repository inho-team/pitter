// @vitest-environment jsdom
import { Box3, Mesh, MeshBasicMaterial, PlaneGeometry } from 'three'
import { afterEach, expect, test, vi } from 'vitest'
import { Bike } from '../src/bike.js'
import { makeBuildings } from '../src/buildings.js'
import { makeSigns } from '../src/signs.js'
import { emptyPlace, type Glow } from '../src/types.js'
import { World } from '../src/world.js'

afterEach(() => vi.restoreAllMocks())

// jsdom has no canvas rasterizer. Use fixed glyph advances and record the labels sent to the texture.
function recordLabels() {
  const labels: string[] = []
  const context = {
    measureText: (text: string) => ({ width: text.length * 48 }),
    fillText: (text: string) => labels.push(text),
    fillRect: vi.fn(),
  }
  const canvas: { getContext(id: string): object | null } = HTMLCanvasElement.prototype
  vi.spyOn(canvas, 'getContext').mockReturnValue(context)
  return labels
}

test('nearby shops compete for wall space and apartment numbers use paint instead of light', () => {
  const labels = recordLabels()
  const data = emptyPlace()
  data.buildings.push(
    {
      type: 'office',
      name: 'Central Tower',
      h: 35,
      guessed: false,
      ring: [
        [0, 0],
        [24, 0],
        [24, 12],
        [0, 12],
      ],
      holes: [],
    },
    {
      type: 'apartments',
      name: '아파트 103동',
      h: 30,
      guessed: false,
      ring: [
        [50, 0],
        [70, 0],
        [70, 10],
        [50, 10],
      ],
      holes: [],
    },
  )
  data.nodes.push(
    { kind: 'shop', name: 'Corner Coffee', p: [12, -1] },
    { kind: 'shop', name: 'Duplicate', p: [13, -1] },
    { kind: 'amenity', name: 'Too far', p: [120, 0] },
  )
  data.roads.push({
    cls: 'primary',
    lanes: 2,
    w: 8,
    oneway: false,
    a: 1,
    b: 2,
    pts: [
      [-20, -8],
      [80, -8],
    ],
  })
  const world = new World(data)
  const glows: Glow[] = []
  const { group, real, total } = makeSigns(world, makeBuildings(world).walls, glows, 2)
  expect(real).toBe(1)
  expect(labels).toHaveLength(total)
  expect(labels).toContain('Corner Coffee')
  expect(labels).toContain('Central Tower')
  expect(labels).toContain('103')
  expect(labels).not.toContain('Duplicate')
  expect(labels).not.toContain('Too far')
  expect(glows.some((g) => g.z === -2.2)).toBe(true)
  const [lit, paint] = group.children as Mesh[]
  const plate = lit.geometry.attributes.position
  // The first shop faces north and its front is capped at five meters.
  const xs = Array.from({ length: 6 }, (_, i) => plate.getX(i))
  expect(Math.min(...xs)).toBeCloseTo(9.5)
  expect(Math.max(...xs)).toBeCloseTo(14.5)
  expect(plate.getZ(0)).toBeCloseTo(-0.28)
  const number = new Box3().setFromObject(paint)
  expect(number.min.y).toBeCloseTo(22.5)
  expect(number.max.y).toBeCloseTo(25.5)
  expect(number.min.x).toBeGreaterThan(49)
  for (const mesh of [lit, paint]) {
    const uv = mesh.geometry.attributes.uv
    expect(uv.count).toBe(mesh.geometry.attributes.position.count)
    for (let i = 0; i < uv.count; i++) {
      expect(uv.getX(i)).toBeGreaterThanOrEqual(0)
      expect(uv.getY(i)).toBeGreaterThanOrEqual(0)
      expect(uv.getX(i)).toBeLessThanOrEqual(1)
      expect(uv.getY(i)).toBeLessThanOrEqual(1)
    }
  }
})

test('the handlebar display uploads rounded km/h on the same texture', () => {
  const labels = recordLabels()
  const bike = new Bike()
  const bounds = new Box3().setFromObject(bike.group)
  expect(bounds.max.z).toBeLessThan(0)
  expect(bounds.min.x).toBeCloseTo(-bounds.max.x)
  const screen = bike.group.children[1] as Mesh<PlaneGeometry, MeshBasicMaterial>
  const map = screen.material.map!
  const version = map.version
  expect(labels.slice(0, 2)).toEqual(['0', 'km/h'])
  labels.length = 0
  bike.show(4.9)
  expect(labels.slice(0, 2)).toEqual(['18', 'km/h'])
  expect(map.version).toBeGreaterThan(version)
})
