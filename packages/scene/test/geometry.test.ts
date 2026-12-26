import { BoxGeometry, BufferGeometry, Float32BufferAttribute, Matrix4, MeshBasicMaterial, Vector3 } from 'three'
import { expect, test } from 'vitest'
import { Layer } from '../src/ground-layer.js'
import { paint, box, instances, merge, tube } from '../src/parts.js'

function polygons(layer: Layer) {
  const mesh = layer.mesh('asphalt', 3)
  const points = mesh.geometry.getAttribute('position')
  const normals = mesh.geometry.getAttribute('normal')
  const edges = mesh.geometry.getAttribute('aEdge')
  expect(edges.count).toBe(points.count)
  expect(normals.count).toBe(points.count)
  expect(mesh.renderOrder).toBe(3)
  expect(mesh.receiveShadow).toBe(true)
  const vertices = Array.from({ length: points.count }, (_, i) => new Vector3().fromBufferAttribute(points, i))
  let area = 0
  for (let i = 0; i < points.count; i += 3) {
    const a = vertices[i]!,
      b = vertices[i + 1]!,
      c = vertices[i + 2]!
    const up = b.clone().sub(a).cross(c.clone().sub(a))
    expect(up.y).toBeGreaterThan(0)
    expect(up.x).toBeCloseTo(0)
    expect(up.z).toBeCloseTo(0)
    area += up.y / 2
  }
  for (let i = 0; i < points.count; i++) {
    expect(points.getY(i)).toBe(0)
    expect(new Vector3().fromBufferAttribute(normals, i).toArray()).toEqual([0, 1, 0])
  }
  return { area, vertices, edges }
}

test('correcting winding preserves the edge attribute belonging to each vertex', () => {
  const layer = new Layer()
  expect(layer.empty).toBe(true)
  layer.tri([0, 0], [2, 0], [0, 3], 0, 2, 3)
  layer.tri([0, 0], [0, 3], [2, 0], 0, 3, 2)
  expect(layer.empty).toBe(false)
  const { edges, vertices, area } = polygons(layer)
  expect(area).toBe(6)
  expect(vertices).toHaveLength(6)
  vertices.forEach(({ x, z }, i) => expect(edges.getX(i)).toBe(x + z))
})

test('a rotated quad has the requested dimensions about its center', () => {
  const layer = new Layer()
  layer.quad(5, -4, 0, 1, 6, 2)
  const { area, vertices } = polygons(layer)
  expect(area).toBe(12)
  expect(vertices).toHaveLength(6)
  expect(new Set(vertices.map((v) => v.x))).toEqual(new Set([4, 6]))
  expect(new Set(vertices.map((v) => v.z))).toEqual(new Set([-7, -1]))
})

test('ribbon marks both edges without filling a zero length segment', () => {
  const layer = new Layer()
  layer.ribbon(
    [
      [1, 1],
      [1, 1],
    ],
    4,
  )
  expect(layer.empty).toBe(true)
  layer.ribbon(
    [
      [0, 0],
      [6, 0],
    ],
    4,
  )
  const { vertices, edges, area } = polygons(layer)
  expect(area).toBe(24)
  expect(vertices).toHaveLength(12)
  vertices.forEach(({ z }, i) => expect(edges.getX(i)).toBe(Math.abs(z) / 2))
})

test('ribbon joins the two segments with a disc at the bend', () => {
  const layer = new Layer()
  layer.ribbon(
    [
      [0, 0],
      [6, 0],
      [6, 5],
    ],
    2,
  )
  const { vertices, area } = polygons(layer)
  expect(vertices).toHaveLength((4 + 4 + 16) * 3)
  expect(area).toBeCloseTo(22 + 8 * Math.sin(Math.PI / 8))
  for (const point of vertices.slice(24)) {
    const radius = point.distanceTo(new Vector3(6, 0, 0))
    if (radius !== 0) expect(radius).toBeCloseTo(1)
  }
})

test('a concave outline leaves its notch unfilled in either order', () => {
  const path: [number, number][] = [
    [0, 0],
    [4, 0],
    [4, 1],
    [1, 1],
    [1, 3],
    [0, 3],
  ]
  for (const ring of [path, [...path].reverse()]) {
    const layer = new Layer()
    layer.poly(ring)
    const { vertices, area } = polygons(layer)
    expect(area).toBe(6)
    expect(vertices).toHaveLength(12)
  }
})

test('painting indexed geometry leaves its original indices and UVs intact', () => {
  const original = new BoxGeometry()
  const painted = paint(original, 0xff0000)
  expect(original.index).not.toBeNull()
  expect(original.hasAttribute('uv')).toBe(true)
  expect(original.hasAttribute('color')).toBe(false)
  expect(painted.index).toBeNull()
  expect(Object.keys(painted.attributes).sort()).toEqual(['color', 'normal', 'position'])
  const colors = painted.getAttribute('color')
  expect(colors.count).toBe(original.index!.count)
  for (let i = 0; i < colors.count; i++)
    expect(new Vector3().fromBufferAttribute(colors, i).toArray()).toEqual([1, 0, 0])
})

test('nonindexed geometry can be recolored and batched without auxiliary attributes', () => {
  const g = new BufferGeometry()
  g.setAttribute('position', new Float32BufferAttribute([1, 2, 3, 4, 5, 6, 7, 8, 9], 3))
  g.setAttribute('weight', new Float32BufferAttribute([1, 2, 3], 1))
  expect(paint(g, 0xff0000)).toBe(g)
  paint(g, 0x00ff00)
  expect(g.hasAttribute('weight')).toBe(false)
  expect(g.getAttribute('color').getY(0)).toBe(1)
  const a = box(2, 2, 2, 0, 0, 0, 0xff0000)
  const b = tube(1, 1, 4, 0, 2, 0, 0x00ff00)
  const combined = merge([a, b])
  expect(combined.getAttribute('position').count).toBe(
    a.getAttribute('position').count + b.getAttribute('position').count,
  )
  combined.computeBoundingBox()
  expect(combined.boundingBox!.min.y).toBe(-1)
  expect(combined.boundingBox!.max.y).toBe(6)
})

test('each instance resets optional transforms and honors shadow settings', () => {
  const mesh = instances(
    new BoxGeometry(),
    new MeshBasicMaterial(),
    [
      { x: 2, y: 4, z: 3, r: Math.PI / 2, s: 2 },
      { x: -1, z: 5 },
    ],
    false,
  )
  expect(mesh.count).toBe(2)
  expect(mesh.frustumCulled).toBe(false)
  expect(mesh.castShadow).toBe(false)
  expect(mesh.receiveShadow).toBe(false)
  const matrix = new Matrix4()
  mesh.getMatrixAt(0, matrix)
  const transformed = new Vector3(1, 0, 0).applyMatrix4(matrix)
  expect(transformed.x).toBeCloseTo(2)
  expect(transformed.y).toBeCloseTo(4)
  expect(transformed.z).toBeCloseTo(1)
  mesh.getMatrixAt(1, matrix)
  expect(matrix.elements).toEqual(new Matrix4().makeTranslation(-1, 0, 5).elements)
})
