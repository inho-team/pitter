import { globSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { koreanText, koreanVideoText, KOREAN_VIDEO_TEXT } from '../src/index.js'

const slots = (s: string) => [...s.matchAll(/\{(\d+)\*?\}/g)].map((m) => m[1]!)
const fill = (s: string) => s.replace(/\{(\d+)\*?\}/g, (_, n: string) => `Zq${n}`)

describe('Korean for the video engine', () => {
  it('uses only arguments that the English has', () => {
    for (const [english, ko] of KOREAN_VIDEO_TEXT) {
      expect(ko, english).toMatch(/[가-힣]/)
      expect(english).not.toMatch(/[가-힣]/)
      expect(slots(english), english).toEqual(slots(english).map((_, i) => String(i)))
      for (const n of slots(ko)) expect(slots(english), english).toContain(n)
    }
  })

  it('finds each message by itself, with its arguments kept', () => {
    const wrong = KOREAN_VIDEO_TEXT.filter(
      ([e]) => e === e.trim() && (e.includes('{0') || e.split(' ').length > 2 || /[.?!]$/.test(e)),
    )
      .map(([e, ko]) => ({ en: e, said: koreanVideoText(fill(e)), ko: fill(ko) }))
      .filter((x) => x.said !== x.ko)
    expect(wrong).toEqual([])
  })

  it.each(['Malgun Gothic', 'Apple SD Gothic Neo'])('keeps the fallback font name %s', (family) => {
    expect(koreanVideoText(`warning: Pretendard not found, using ${family} instead`)).toBe(
      `경고: Pretendard를 찾지 못해 대체 글꼴을 사용합니다. ${family}`,
    )
  })

  it('has no Korean for a message that the engine no longer says', () => {
    const root = fileURLToPath(new URL('../../video-engine/crates', import.meta.url))
    const code = globSync('**/*.rs', { cwd: root })
      .map((f) => readFileSync(`${root}/${f}`, 'utf8'))
      .join('\n')
      .replace(/\\\r?\n\s*/g, '')
      .replace(/\\(["\\])/g, '$1')
      .replace(/\{\{/g, '{')
      .replace(/\}\}/g, '}')
    const gone = KOREAN_VIDEO_TEXT.filter(([e]) => e.split(/\{\d+\*?\}/).some((part) => !code.includes(part.trim())))
    expect(gone.map(([e]) => e)).toEqual([])
  })

  it('translates each problem in the output, after the place it is in', () => {
    const said = [
      'note: narration is loud',
      'scenes[3]: dur must be greater than 0',
      'error: scene error: board scene [n01, n02]: lines is empty',
      '  some output of ffmpeg',
    ]
    const [note, scene, error, other] = koreanVideoText(said.join('\n')).split('\n')
    expect(note).toBe('참고: narration is loud')
    expect(scene).toMatch(/^scenes\[3\]: dur는 0보다 커야/)
    expect(error).toBe('오류: 장면 오류: board 장면 [n01, n02]: lines가 비어 있습니다')
    expect(other).toBe('  some output of ffmpeg')
  })

  it('translates a failed render in a workflow, and leaves other programs alone', () => {
    expect(koreanText('Render(n-2): error: unsupported encoder: x265')).toBe(
      'Render(n-2): 오류: 지원하지 않는 인코더입니다. x265',
    )
    for (const text of [
      'error: failed to push some refs',
      'I/O error: disk is full',
      'Deploy(a): exit code 1',
      'git failed: remote rejected',
      'number',
      'my own words\nerror: unsupported encoder: x265\nmore words',
    ])
      expect(koreanText(text)).toBe(text)
  })

  it('knows a problem after the number of a part', () => {
    expect(koreanVideoText('scene 1(model3d): parts[2] file must be a .glb file')).toBe(
      '장면 1(model3d): parts[2] file에는 .glb 파일을 지정하세요',
    )
  })
})

it('keeps the sentence ID and the two words in a transcript review', () => {
  expect(koreanVideoText('n02: Check the recording. Script “손잡이에”, transcript “돈잡이에”.')).toBe(
    'n02: 대본은 “손잡이에”입니다. “돈잡이에” 부분을 다시 들어 보세요.',
  )
})

it('asks the reviewer to compare the replacement with nearby dialogue', () => {
  expect(koreanVideoText('PATCH_REVIEW n04: speaker consistency requires a listening check.')).toBe(
    'n04 문장을 앞뒤 대사와 비교해 같은 목소리로 들리는지 확인해 주세요.',
  )
})
