// Coordinates in the lesson are millimetres, Z up. Each face is a separate
// primitive so the cut wood and the original painted faces retain their colors.
export function cells(n) {
  const cells = []
  for (let x = 0; x < n; x++)
    for (let y = 0; y < n; y++)
      for (let z = 0; z < n; z++) {
        const side = [x, y, z].map((i) => (i === 0 ? -1 : i === n - 1 ? 1 : 0))
        const p = [x, y, z].map((i) => (i - (n - 1) / 2) * 10)
        cells.push({
          x,
          y,
          z,
          p,
          side,
          count: side.filter(Boolean).length,
          node: side.map((i) => 'abc'[i + 1]).join(''),
        })
      }
  return cells
}

export function solid() {
  const nodes = [],
    meshes = [],
    bufferViews = [],
    accessors = [],
    vertices = []
  const materials = [
    [1, 0.68, 0.32],
    [1, 0.082, 0.018],
    [0.2, 0.09, 0.036],
  ].map((rgb) => ({ pbrMetallicRoughness: { baseColorFactor: [...rgb, 1], roughnessFactor: 0.67, metallicFactor: 0 } }))
  const face = (points) => {
    const start = vertices.length
    for (const [x, y, z] of points) vertices.push(x / 1000, z / 1000, -y / 1000)
    const groups = [0, 1, 2].map((i) => vertices.slice(start).filter((_, j) => j % 3 === i))
    const bufferView = bufferViews.push({ buffer: 0, byteOffset: start * 4, byteLength: points.length * 12 }) - 1
    return (
      accessors.push({
        bufferView,
        componentType: 5126,
        count: points.length,
        type: 'VEC3',
        min: groups.map((g) => Math.min(...g)),
        max: groups.map((g) => Math.max(...g)),
      }) - 1
    )
  }
  const surfaces = [],
    edges = []
  const inner = 4.59,
    outer = 4.91
  function polygon(quad, normal, target) {
    const [a, b, c] = quad
    const u = b.map((v, i) => v - a[i]),
      v = c.map((w, i) => w - a[i])
    const dot = normal.reduce(
      (s, k, i) => s + k * (u[(i + 1) % 3] * v[(i + 2) % 3] - u[(i + 2) % 3] * v[(i + 1) % 3]),
      0,
    )
    if (dot < 0) quad.reverse()
    for (let i = 2; i < quad.length; i++) target.push(quad[0], quad[i - 1], quad[i])
  }
  for (let axis = 0; axis < 3; axis++) {
    const u = (axis + 1) % 3,
      v = (axis + 2) % 3
    for (const sign of [-1, 1]) {
      const normal = [0, 0, 0]
      normal[axis] = sign
      const points = []
      polygon(
        [
          [-1, -1],
          [1, -1],
          [1, 1],
          [-1, 1],
        ].map(([a, b]) => {
          const p = [0, 0, 0]
          p[axis] = sign * outer
          p[u] = a * inner
          p[v] = b * inner
          return p
        }),
        normal,
        points,
      )
      surfaces.push({ axis, sign, index: face(points) })
      for (const b of [-1, 1]) {
        const n = [...normal]
        n[u] = b
        polygon(
          [
            [-1, inner, outer],
            [1, inner, outer],
            [1, outer, inner],
            [-1, outer, inner],
          ].map(([s, a, h]) => {
            const p = [0, 0, 0]
            p[axis] = sign * a
            p[u] = b * h
            p[v] = s * inner
            return p
          }),
          n,
          edges,
        )
      }
    }
  }
  for (const { side } of cells(2))
    polygon(
      [0, 1, 2].map((i) => side.map((s, j) => s * (i === j ? outer : inner))),
      side,
      edges,
    )
  const bevel = face(edges)
  for (const { node: name, side } of cells(3)) {
    const primitives = surfaces.map(({ axis, sign, index }) => ({
      attributes: { POSITION: index },
      material: side[axis] === sign ? 1 : 0,
    }))
    primitives.push({ attributes: { POSITION: bevel }, material: 2 })
    nodes.push({ name, mesh: meshes.push({ primitives }) - 1 })
  }
  const bin = Buffer.from(new Float32Array(vertices).buffer)
  const doc = JSON.stringify({
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: nodes.map((_, i) => i) }],
    nodes,
    meshes,
    materials,
    accessors,
    bufferViews,
    buffers: [{ byteLength: bin.length }],
  })
  const text = Buffer.from(doc.padEnd(Math.ceil(doc.length / 4) * 4))
  const words = (...numbers) => Buffer.from(new Uint32Array(numbers).buffer)
  return Buffer.concat([
    words(0x46546c67, 2, 28 + text.length + bin.length, text.length, 0x4e4f534a),
    text,
    words(bin.length, 0x004e4942),
    bin,
  ])
}
