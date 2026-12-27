import { mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { randomInt } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { synthesize, macVoice } from '../src/video/synthesis.js'

const groups = {
  numbers: [
    '2026년 12월 27일 오후 3시 15분입니다.',
    '구독료는 한 달에 12,900원입니다.',
    '기온이 영하 3.5도까지 내려갔습니다.',
    '매출은 작년보다 7.2% 늘었습니다.',
    '지름이 8 mm라면 반지름은 4 mm입니다.',
  ],
  names: [
    '서울역에서 KTX를 탔습니다.',
    'GPU 사용량을 확인해 주세요.',
    'USB 케이블을 꽂았습니다.',
    '제주도 서귀포시에서 출발했습니다.',
    '김서연 씨는 광화문에서 내렸습니다.',
  ],
  sounds: [
    '꽃이 활짝 피었습니다.',
    '같이 걷다가 밭을 지났습니다.',
    '값이 올랐는데도 많이 팔렸습니다.',
    '옷 안에 작은 주머니가 있습니다.',
    '읽고 싶은 책을 골랐습니다.',
  ],
  long: [
    '문을 열자 바람이 들어왔고, 책상 위에 쌓여 있던 종이가 한 장씩 바닥으로 떨어졌습니다.',
    '화면을 천천히 돌려 보면, 처음에는 보이지 않았던 작은 구멍이 오른쪽 아래에 나타납니다.',
    '기차가 역에 도착했을 때는 이미 비가 그쳐서, 우산을 펴지 않고도 집까지 걸어갈 수 있었습니다.',
    '숫자만 보면 비슷해 보이지만, 가로축의 간격을 맞춰서 두 그래프를 겹쳐 보면 차이가 드러납니다.',
    '마지막 문장을 고친 뒤에는 바로 다음 장면의 시작 시간과 자막이 함께 바뀌었는지 확인합니다.',
  ],
  emotion: [
    '와, 드디어 해냈구나!',
    '미안해. 조금 더 일찍 말할 걸 그랬어.',
    '잠깐만, 아직 문을 열면 안 돼!',
    '다행이다. 이제 좀 마음이 놓이네.',
    '그렇게 오래 기다렸는데, 오늘도 못 만났어.',
  ],
  dialogue: ['지금 어디야?', '응, 여기야.', '정말 그렇게 생각해?', '아니, 잠깐만.', '그럼 내일 다시 볼까?'],
}
const [destination, ...names] = process.argv.slice(2)
if (!destination || names.length !== 2) throw new Error('Pass a new folder and two installed macOS voice names.')
const dir = resolve(destination)
mkdirSync(dir, { mode: 0o700 })
const episode = join(dir, 'episode.json')
const lines = Object.entries(groups).flatMap(([group, list]) =>
  list.map((narration, i) => ({ id: group + '-' + (i + 1), narration })),
)
writeFileSync(episode, JSON.stringify({ lines }, null, 2))
const speak = macVoice('ffmpeg')
const summary: Array<{
  voice: string
  firstMs: number
  elapsedMs: number
  duration: number
  rtf: number
  peak: number
  audioDir: string
}> = []
for (const voice of names) {
  const started = performance.now()
  let firstMs = 0
  const result = await synthesize(
    { kind: 'synthesize', episode, voice, rate: 155 },
    speak,
    new AbortController().signal,
    (n) => {
      if (n === 1) firstMs = performance.now() - started
    },
  )
  const elapsedMs = performance.now() - started
  const takes: { id: string; samples: number; peak: number }[] = JSON.parse(
    readFileSync(join(result.audioDir, 'takes.json'), 'utf8'),
  ).takes
  const duration = takes.reduce((t, x) => t + x.samples, 0) / 48000
  const entry = {
    voice,
    firstMs,
    elapsedMs,
    duration,
    rtf: elapsedMs / 1000 / duration,
    peak: Math.max(...takes.map((t) => t.peak)),
    audioDir: result.audioDir,
  }
  console.log(entry)
  summary.push(entry)
}
const key: Record<string, string> = {}
const rows = lines.map(({ id, narration }) => {
  const flip = randomInt(2)
  const players = ['A', 'B'].map((label, i) => {
    const take = summary[(flip + i) % 2]!
    const name = id + '-' + label
    key[name] = take.voice
    execFileSync('ffmpeg', [
      '-v',
      'error',
      '-nostdin',
      '-i',
      join(take.audioDir, id + '.wav'),
      '-af',
      'loudnorm=I=-19:TP=-2:LRA=7',
      '-ar',
      '48000',
      join(dir, name + '.wav'),
    ])
    return '<label>' + label + ' <audio controls preload="none" src="' + name + '.wav"></audio></label>'
  })
  return (
    '<section><h2>' +
    narration +
    '</h2>' +
    players.join('') +
    '<p><label>평가 <input name="' +
    id +
    '" placeholder="오독, 자연스러움과 화자 일관성(각 1~5점)을 기록하세요."></label></p></section>'
  )
})
writeFileSync(join(dir, 'results.json'), JSON.stringify({ summary, key }, null, 2))
writeFileSync(
  join(dir, 'index.html'),
  `<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>한국어 음성 평가</title>
<style>body{max-width:850px;margin:auto;padding:24px;font:16px/1.6 system-ui;color:#152635}section{border-top:1px solid #cfd6db;padding:14px 0}h2{font-size:18px}audio{vertical-align:middle;margin:6px;max-width:85%}input{width:85%;padding:9px}button{padding:10px 18px}</style>
<h1>한국어 음성 평가</h1><p>문장마다 두 음성의 순서를 섞었습니다. 각 문장에서 A와 B를 듣고 평가를 적어 주세요. 창을 닫기 전에 결과를 저장하세요.</p><form>${rows.join('')}</form><button>평가 결과 저장</button><script>
document.querySelector('button').onclick=()=>{const a=document.createElement('a');a.download='ratings.json';a.href=URL.createObjectURL(new Blob([JSON.stringify(Object.fromEntries(new FormData(document.forms[0])),null,2)]));a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000)}
</script></html>`,
)
