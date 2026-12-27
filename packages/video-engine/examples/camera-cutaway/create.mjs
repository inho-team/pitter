import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

if (!process.argv[2]) throw new Error('Choose a new episode directory')
const dir = resolve(process.argv[2])
const source = fileURLToPath(new URL('camera.sculta', import.meta.url))
mkdirSync(dir)
const geometry = JSON.parse(
  execFileSync('sculta', ['eval', '--unit', 'mm', '--scene', '--json', '--out', join(dir, 'camera.glb'), source], {
    encoding: 'utf8',
  }),
)
if (
  !geometry.ok ||
  geometry.boolean_approximate ||
  geometry.warnings.length ||
  Object.values(geometry.parts).some((p) => !p.watertight || p.degenerate_faces || p.non_manifold_edges)
)
  throw new Error('Inspect model geometry and warnings')
writeFileSync(join(dir, 'geometry.json'), JSON.stringify(geometry, null, 2))
const moving = new Set(['adapter', 'barrel', 'focus', 'rim', 'glass', 'iris', 'pupil', 'glint'])
const parts = Object.keys(geometry.parts).map((node) => ({
  node,
  file: 'camera.glb',
  rights: '이 예제를 위해 직접 설계한 카메라 모형입니다.',
  explode_by: moving.has(node) ? [96, 0, 0] : undefined,
}))
const text = JSON.parse(readFileSync(new URL('voice.json', import.meta.url))).text
const lines = text.split(/(?<=[.?]) /).map((narration, i) => ({ id: 'n0' + (i + 1), narration }))
if (lines.length !== 5 || parts.length !== 21 || ![...moving].every((name) => geometry.parts[name]))
  throw new Error('Check the shot list and lens parts')
// The entire lens travels along +X. Its swept bounds must clear every fixed part.
// Contact at the mount is intentional, so touching faces are allowed.
const bounds = geometry.parts
if (Math.abs(bounds.adapter.bbox_min[0] - bounds.socket.bbox_max[0]) > 1e-5)
  throw new Error('Lens does not meet the socket')
for (const lens of parts.filter((p) => p.explode_by)) {
  const { bbox_min: min, bbox_max: max } = bounds[lens.node]
  for (const fixed of parts.filter((p) => !p.explode_by)) {
    const other = bounds[fixed.node]
    const overlaps = min.every(
      (lo, axis) => lo < other.bbox_max[axis] - 1e-5 && max[axis] + lens.explode_by[axis] > other.bbox_min[axis] + 1e-5,
    )
    if (overlaps) throw new Error(lens.node + ' crosses ' + fixed.node)
  }
}
const assembly = [
  [0, 0],
  ['n02.start', 0],
  ['n02.end-0.25', 1],
  ['n05.start', 1],
  ['n05.end-0.15', 0],
  [1, 0],
].map(([time, amount]) => ({ time, amount, ease: 'smooth' }))
const view = (time, eye, target, fov_y) => ({ time, eye, target, fov_y, ease: 'smooth' })
const hero = (time) => view(time, [210, -117, 74], [4, -7, 1], 34)
const wide = (time) => view(time, [215, -241, 68], [53, 0, 0], 34)
const keys = [
  hero(0),
  view('n02.start', [180, -155, 56], [5, -7, 0], 34),
  wide('n02.end'),
  view('n03.end', [131, -94, 21], [0, 0, -2], 35),
  view('n04.end-1.15', [117, -64, 10], [0, 0, -2], 36),
  wide('n05.start+0.35'),
  hero(1),
]
const overlays = [
  {
    type: 'text',
    text: '카메라의 구조',
    x: 0.05,
    y: 0.086,
    px: 44,
    ink: 'w',
    align: 'left',
    at: 0,
    until: 'n02.end-0.5',
    dur: 0.28,
  },
  {
    type: 'text',
    text: '렌즈와 센서',
    x: 0.05,
    y: 0.148,
    px: 34,
    ink: 'y',
    align: 'left',
    at: 0,
    until: 'n02.end-0.5',
    dur: 0.28,
  },
]
const scene = {
  kind: 'model3d',
  lines: lines.map((l) => l.id),
  background: '#102136',
  light: [6, -4, 8],
  camera_path: { keys },
  parts,
  assembly,
  overlays,
}
const episode = {
  channel: 'example',
  format: { aspect: '16:9', fps: 30 },
  timing: { lead_in: 0.55, outro: 0.85 },
  lines,
  scenes: [scene],
}
writeFileSync(join(dir, 'episode.json'), JSON.stringify(episode, null, 2) + '\n')
