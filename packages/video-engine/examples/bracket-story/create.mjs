// Build an editable episode from the milling example, retaining its model attribution.
import { copyFileSync, mkdirSync, readFileSync, writeFileSync, constants } from 'node:fs'
import { join, resolve } from 'node:path'
if (!process.argv[2]) throw new Error('Pass a new output folder')
const dir = resolve(process.argv[2])
mkdirSync(dir)
const source = new URL('../milling/', import.meta.url)
const episode = JSON.parse(readFileSync(new URL('episode.json', source), 'utf8'))
copyFileSync(new URL('milling.glb', source), join(dir, 'milling.glb'), constants.COPYFILE_EXCL)
const milling = episode.scenes[0]
const lines = [
  ['intro', '이 모서리, 왜 둥글까요?'],
  ['before', '처음에는 모서리가 반듯한 직사각형 금속판이었습니다.'],
  ['shape', '오른쪽 위를 깎아 내면 이렇게 기역자 모양의 부품이 남습니다.'],
  ['focus', '바깥쪽은 뾰족한데, 안쪽을 확대해 보면 작은 곡선이 보입니다.'],
  ['tool', '그 이유는 깎는 공구의 모양에 있습니다.'],
  ['round', '위에서 보면 공구의 끝이 동그랗죠.'],
  ['n01', '주황색으로 표시한 부분을 한 줄씩 깎으면서 안쪽 벽까지 이동합니다.'],
  ['n02', '이제 양쪽 끝에 드릴로 구멍을 하나씩 뚫습니다.'],
  ['n03', '구멍의 중심을 따라 잘라 보면 구멍이 아래까지 뚫린 게 보입니다.'],
  ['back', '다시 처음에 본 모서리로 돌아가 볼까요?'],
  ['radius', '여기에 쓴 공구는 지름이 8 mm입니다.'],
  ['answer', '공구가 벽에 닿아도 중심은 벽에서 반지름만큼 떨어져 있습니다.'],
  ['trace', '공구가 방향을 바꾸는 순간에도 날 끝은 둥근 궤적을 그립니다.'],
  ['close', '그래서 안쪽 모서리에 반지름 4 mm의 둥근 자국이 남는 겁니다.'],
]
episode.lines = lines.map(([id, narration]) => ({ id, narration }))
function shot(id, node, label, eye, end, target = [30, 22, 0], fov_y = 32) {
  return {
    kind: 'model3d',
    lines: [id],
    background: '#E9EEF4',
    parts: [{ file: 'milling.glb', rights: milling.parts[0].rights, node }],
    camera_path: {
      keys: [
        { time: 0, eye, target, fov_y },
        { time: id + '.end', eye: end, target, fov_y, ease: 'smooth' },
      ],
    },
    overlays: [
      { type: 'text', at: id + '.start', until: id + '.end', text: label, x: 0.05, y: 0.08, px: 42, box: true },
    ],
  }
}
const top = [30, 21, 145],
  side = [111, -77, 100],
  corner = [24, 19, 0]
episode.scenes = [
  shot('intro', 'done', '왜 안쪽만 둥글까?', [24, 15, 125], [24, 13, 64], corner),
  shot('before', 's0', '가공 전', side, top),
  shot('shape', 'done', '가공 후', top, side),
  shot('focus', 'done', '안쪽 모서리', [60, -30, 78], [26, 12, 40], corner),
  shot('tool', 's5', '공구가 지나간 자리', [24, 32, 145], [24, 34, 69], [24, 40, 0]),
  shot('round', 's5', '원형 절삭면', [24, 34, 69], [24, 39, 45], [24, 40, 0]),
  milling,
  shot('back', 'done', '다시 위에서 보면', side, top),
  shot('radius', 's20', '공구 지름 8 mm', [24, 14, 145], [24, 18, 55], corner),
  shot('answer', 's23', '중심에서 벽까지', [24, 18, 55], [44, -10, 43], corner),
  shot('trace', 's23', '날 끝의 궤적', [34, -8, 51], [24, 17, 38], corner),
  shot('close', 'done', '안쪽 반지름 4 mm', [24, 18, 39], [24, 14, 162], corner),
]
writeFileSync(join(dir, 'episode.json'), JSON.stringify(episode, null, 2))
writeFileSync(
  join(dir, 'voices.json'),
  JSON.stringify(
    {
      radius: { spoken: '여기에 쓴 공구는 지름이 팔 밀리미터입니다.' },
      close: { spoken: '그래서 안쪽 모서리에 반지름 사 밀리미터의 둥근 자국이 남는 겁니다.' },
    },
    null,
    2,
  ),
)
