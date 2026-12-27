import { mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { randomInt } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { synthesize, macVoice } from '../src/video/synthesis.js'

import corpus from './voice-corpus.json' with { type: 'json' }

const [destination, ...names] = process.argv.slice(2)
const spoken = names.at(-1) === '--spoken'
if (spoken) names.pop()
if (!destination || names.length !== 2) throw new Error('Pass a new folder and two installed macOS voice names.')
const dir = resolve(destination)
mkdirSync(dir, { mode: 0o700 })
const episode = join(dir, 'episode.json')
const lines = corpus.map(({ id, narration }) => ({ id, narration }))
if (spoken) {
  const overrides = Object.fromEntries(corpus.filter((l) => l.spoken).map((l) => [l.id, { spoken: l.spoken }]))
  writeFileSync(join(dir, 'voices.json'), JSON.stringify(overrides, null, 2))
}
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
