import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { cells, solid } from './solid.mjs'
import assert from 'node:assert/strict'

const id = (n) => 'n' + String(n).padStart(2, '0')
const lines = readFileSync(new URL('script.txt', import.meta.url), 'utf8')
  .trim()
  .split('\n')
  .map((narration, i) => ({ id: id(i + 1), narration }))
const scenes = []
const all = cells(3),
  four = cells(4),
  five = cells(5)
const count = (k, source = all) => source.filter((c) => c.count === k)
const inside = (c) => !c.count
const layer = (z, source = all) => source.filter((c) => c.z === z)
const mid = layer(1)
const top = layer(2)
const row = top.filter((c) => c.y === 0)
const faces = all.filter((c) => c.y === 0)
const corner = all.filter((c) => c.x === 2 && c.z === 2 && c.y === 0)
const front = faces.filter((c) => c.count === 1)
const edge = row.filter((c) => c.count === 2)
const palette = ['#FFE1A3', '#49D6CD', '#FFB41F', '#FF5A40']
const group = (c) => palette[c.count]
const focus = (select) => (c) => (select(c) ? '#FFAA29' : '#52677F')
const overhead = { azimuth: [-90, -90], elevation: [76, 89], zoom: [1.01, 1.04] }
const straight = { azimuth: [-93, -90], elevation: [12, 0], zoom: [1.04, 1.07] }
const spin = { azimuth: [-60, 126], elevation: [32, 22], zoom: [0.84, 0.88] }
const side = { azimuth: [-74, -28], elevation: [34, 29], zoom: [0.84, 0.92] }
const high = { azimuth: [-25, -60], elevation: [27, 55], zoom: [0.88, 0.92] }
function path(radius, start, end, z) {
  return {
    keys: [start, (start + end) / 2, end].map((deg, i) => ({
      time: i / 2,
      eye: [radius * Math.cos((deg * Math.PI) / 180), radius * Math.sin((deg * Math.PI) / 180), z],
      target: [0, 0, 0],
      fov_y: 34,
    })),
  }
}
function shot(first, last, heading, formula, set, options = {}) {
  const { camera, track, color, spread, amounts, animation, light } = options
  const labels = []
  for (const aspect of ['16:9', '9:16']) {
    const tall = aspect === '9:16'
    const label = (text, y, px, ink) => ({
      type: 'text',
      screen_space: tall,
      at: 0,
      aspect,
      text,
      x: tall ? 0.5 : 0.052,
      y,
      align: tall ? 'center' : 'left',
      px,
      ink,
      dur: 0.28,
    })
    labels.push(
      label(heading, tall ? 0.13 : 0.085, tall ? 55 : 41, 'w'),
      label(formula, tall ? 0.185 : 0.145, tall ? 71 : 54, 'y'),
    )
  }
  const parts = set.map((c) => ({
    file: 'paint.glb',
    rights: '직접 생성한 기하 모델입니다.',
    node: c.node,
    at: c.p,
    color: color?.(c),
    explode_by: spread?.(c),
    animation: animation?.(c),
  }))
  const assembly = amounts?.map(([time, amount]) => ({ time, amount, ease: 'smooth' }))
  scenes.push({
    kind: 'model3d',
    lines: lines.slice(first - 1, last).map((l) => l.id),
    background: '#101D30',
    light: light ?? [3, -5, 8],
    parts,
    assembly,
    ...(track ? { camera_path: track } : { camera: camera ?? (scenes.length % 2 ? side : high) }),
    overlays: labels,
  })
}
const expand = (c) => c.p.map((n) => n * 0.54)
const open = [
  [0, 0],
  [0.86, 1],
  [1, 1],
]
const close = [
  [0, 1],
  [0.84, 0],
  [1, 0],
]
const peel = (c) => [0, 0, c.p[2] * 1.32]
const move = (to) => [
  { time: 0, position: [0, 0, 0] },
  { time: 0.84, position: to, ease: 'smooth' },
]
shot(1, 2, '색이 안 묻은 조각', '몇 개일까?', all, {
  track: path(133, -66, -28, 80),
  spread: expand,
  amounts: [
    [0, 1],
    ['n02.start', 0],
    [1, 0],
  ],
})
shot(3, 4, '한 변을 세 칸으로', '3 × 3 × 3 = 27', all, {
  track: path(130, -28, -70, 87),
  spread: expand,
  amounts: [
    [0, 0],
    ['n04.start', 0.25],
    [0.93, 1],
    [1, 1],
  ],
})
shot(
  5,
  5,
  '칠한 면의 수',
  '3면  /  1면',
  [
    { ...corner[0], p: [-8, 0, 0] },
    { ...front[0], p: [8, 0, 0] },
  ],
  { camera: { azimuth: [-50, -70], elevation: [37, 18], zoom: [0.98, 1.05] } },
)
shot(6, 7, '색이 묻지 않은 곳', '어디일까?', all, { spread: peel, amounts: open, camera: side })
shot(8, 9, '위아래 두 층', '9 + 9 = 18', all, { spread: peel, amounts: open, color: focus((c) => c.z !== 1) })
shot(10, 11, '가운데 층', '3 × 3 = 9', mid, { camera: overhead, color: focus((c) => c.count > 0) })
shot(12, 13, '테두리 여덟 개', '9 − 8 = 1', mid, {
  camera: overhead,
  spread: expand,
  amounts: open,
  color: focus(inside),
})
shot(14, 14, '한가운데', '0면', count(0), { camera: spin })
shot(
  15,
  15,
  '겉에 닿는 조각',
  '27 − 1 = 26',
  all.filter((c) => c.count),
  { spread: expand, amounts: close },
)
shot(16, 17, '오른쪽 위 꼭짓점', '앞 + 위 + 오른쪽', corner, {
  camera: { azimuth: [-82, -35], elevation: [12, 38], zoom: [0.94, 0.94] },
})
shot(18, 18, '세 면이 만나는 점', '3면', all, {
  color: focus((c) => c.count === 3),
  animation: (c) => (c.count === 3 ? move(c.p.map((x) => x * 0.4)) : undefined),
})
shot(19, 20, '꼭짓점', '4 + 4 = 8', count(3), { spread: peel, amounts: close, camera: side })
shot(21, 22, '앞쪽 윗줄', '양 끝을 빼면?', row, { camera: side, color: focus((c) => c.count === 2) })
shot(23, 24, '모서리', '위 + 앞', edge, { camera: { azimuth: [-130, -54], elevation: [15, 50], zoom: [0.88, 0.98] } })
shot(
  25,
  26,
  '위와 아래',
  '4 + 4 = 8',
  count(2).filter((c) => c.z !== 1),
  { camera: high },
)
shot(27, 27, '세로 모서리까지', '8 + 4 = 12', count(2), {
  color: focus((c) => c.z === 1),
  spread: expand,
  amounts: close,
})
shot(
  28,
  29,
  '세 면과 두 면',
  '8 + 12 = 20',
  all.filter((c) => c.count > 1),
  { color: group, spread: expand, amounts: open },
)
shot(30, 31, '앞면의 한가운데', '1면', faces, { camera: straight, color: focus((c) => c.count === 1) })
shot(32, 32, '앞쪽만 칠한 조각', '1면', front, { camera: side })
shot(33, 33, '여섯 면의 중심', '6 × 1 = 6', count(1), { spread: expand, amounts: close, camera: side })
shot(34, 36, '조각 수 검산', '8 + 12 + 6 + 1 = 27', all, {
  color: group,
  camera: high,
  spread: expand,
  amounts: [
    [0, 1],
    ['n35.start', 0.75],
    ['n36.start', 0.42],
    [1, 0],
  ],
})
shot(37, 38, '다르게 세기', '조각 → 칠한 면', all, { camera: side, spread: expand, amounts: open })
shot(39, 39, '한 면의 정사각형', '3 × 3 = 9', top, { camera: overhead })
shot(40, 40, '여섯 면의 합', '9 × 6 = 54', all, { camera: spin })
shot(41, 41, '꼭짓점 여덟 곳', '8 × 3 = 24', count(3), { camera: high })
shot(42, 42, '모서리 열두 곳', '12 × 2 = 24', count(2), { camera: side })
shot(43, 43, '면의 중심 여섯 곳', '24 + 24 + 6 = 54', count(1), { camera: high })
shot(44, 45, '한 변을 네 칸으로', '4 × 4 × 4 = 64', four, { spread: expand, amounts: close, camera: side })
shot(46, 47, '양 끝을 빼면', '4 − 2 = 2', layer(3, four), {
  camera: overhead,
  color: focus((c) => c.x === 1 || c.x === 2),
})
shot(48, 49, '안쪽 덩어리', '2 × 2 × 2 = 8', count(0, four), { camera: high, spread: expand, amounts: close })
shot(50, 50, '속 조각의 변화', '1 → 8', count(0, four), { spread: expand, amounts: open })
shot(51, 51, '꼭짓점', '여전히 8개', count(3, four))
shot(52, 53, '모서리마다 두 개', '12 × 2 = 24', count(2, four), { spread: expand, amounts: close, color: group })
shot(54, 55, '한 면마다 네 개', '6 × 4 = 24', count(1, four), { spread: expand, amounts: open, color: group })
shot(
  56,
  56,
  '두 종류의 조각',
  '24 = 24',
  four.filter((c) => [1, 2].includes(c.count)),
  { color: group },
)
shot(57, 58, '한 변을 다섯 칸으로', '5 × 5 × 5 = 125', five, { spread: expand, amounts: open })
shot(59, 59, '양쪽 한 칸씩', '5 − 2 = 3', layer(4, five), { color: focus((c) => c.count === 1), camera: overhead })
shot(60, 61, '한 겹 안쪽', '3 × 3 × 3 = 27', count(0, five), { spread: expand, amounts: close })
shot(62, 63, '한 변이 n칸이면', '(n − 2)³', layer(1, four), {
  camera: overhead,
  spread: expand,
  amounts: open,
  color: focus(inside),
})
shot(64, 64, '처음의 세 칸', '(3 − 2)³ = 1', mid, {
  camera: overhead,
  spread: expand,
  amounts: open,
  color: focus(inside),
})
shot(65, 65, '바로 한가운데', '1개', count(0), { camera: spin })
assert.deepEqual(
  scenes.flatMap((s) => s.lines),
  lines.map((l) => l.id),
)
for (const [n, set] of [
  [3, all],
  [4, four],
  [5, five],
]) {
  assert.deepEqual(
    [0, 1, 2, 3].map((k) => count(k, set).length),
    [(n - 2) ** 3, 6 * (n - 2) ** 2, 12 * (n - 2), 8],
  )
  assert.equal(
    set.reduce((sum, c) => sum + c.count, 0),
    6 * n * n,
  )
}
if (!process.argv[2]) throw new Error('Pass a new output folder')
const dir = resolve(process.argv[2])
mkdirSync(dir)
writeFileSync(join(dir, 'paint.glb'), solid())
writeFileSync(
  join(dir, 'episode.json'),
  JSON.stringify(
    { channel: 'example', format: { aspect: '16:9', fps: 30 }, timing: { lead_in: 0, outro: 0.5 }, lines, scenes },
    null,
    2,
  ),
)
