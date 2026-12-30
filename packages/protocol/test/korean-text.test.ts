import * as z from 'zod'
import { en } from 'zod/locales'
import { describe, expect, it } from 'vitest'
import { alertText, koreanReviewLabel, koreanText, KOREAN_TEXT } from '../src/index.js'

const slots = (s: string) => [...s.matchAll(/\{(\d+)\*?\}/g)].map((m) => m[1]!)
const fill = (s: string) => s.replace(/\{(\d+)\*?\}/g, (_, n: string) => `Zq${n}`)

describe('Korean for server messages', () => {
  it('describes chat locations without asking for internal tools', () => {
    for (const message of [
      'Choose a project folder.',
      'Another task is using this folder. Your request is queued.',
      'Check the original project folder and request the review again.',
      'Could not confirm whether the new folder was created. Check the project folders before trying again.',
    ]) {
      expect(koreanText(message)).toContain('폴더')
      expect(koreanText(message)).not.toContain('워크트리')
    }
  })

  it('has the same arguments in both languages', () => {
    for (const [english, ko] of KOREAN_TEXT) {
      expect(ko, english).toMatch(/[가-힣]/)
      expect(english).not.toMatch(/[가-힣]/)
      expect([...new Set(slots(ko))].sort(), english).toEqual([...new Set(slots(english))].sort())
    }
  })

  it('finds each message by itself, with its arguments kept', () => {
    const wrong = KOREAN_TEXT.filter(([e]) => e.includes('{0') || e.split(' ').length > 2 || /[.?!]$/.test(e))
      .map(([e, ko]) => ({ said: koreanText(fill(e)), ko: fill(ko) }))
      .filter((x) => x.said !== x.ko)
    expect(wrong).toEqual([])
  })

  it('keeps names, paths and numbers as they are, even when they look like server text', () => {
    expect(koreanText('No such worktree: C:\\work\\not connected')).toBe('워크트리가 없다: C:\\work\\not connected')
    expect(koreanText('Alice reached its limit, so the work went to Worktree.')).toBe(
      'Alice의 한도가 차서 Worktree에게 넘겼어요.',
    )
    expect(koreanText('No such device: $1 {1}')).toBe('기기가 없다: $1 {1}')
  })

  it('leaves text from other programs and from people alone', () => {
    for (const text of [
      "fatal: 'feature' is already checked out at '/tmp/x'",
      'zsh: command not found: foo',
      'done',
      'model',
      'Workflow',
      'not verified',
      'Please fix this: Choose the project folder again.',
      'Choose the project folder again.\nand my own words',
      'Choose a worktree to run in. Then start.',
      '이미 한국어인 글',
      '',
    ])
      expect(koreanText(text)).toBe(text)
  })

  it('words validation messages in Korean, with the field names kept', () => {
    const shape = z.object({ name: z.string().min(1), port: z.number().max(65535), kind: z.enum(['a', 'b']) })
    const r = shape.safeParse({ name: '', port: 70000, kind: 'c' }, { error: en().localeError })
    const line = r.error!.issues.map((i) => `${i.path.join('.')} ${i.message}`).join('; ')
    expect(line).toMatch(/^name Too small/)
    expect(koreanText(line)).toBe(
      'name string이 너무 작습니다: 1문자 이상이어야 합니다; port number이 너무 큽니다: 65535 이하여야 합니다; kind 잘못된 옵션: "a"또는 "b" 중 하나여야 합니다',
    )
    expect(koreanText('Invalid input: expected string, received undefined')).toBe(
      '잘못된 입력: 예상 타입은 string, 받은 타입은 undefined입니다',
    )
    expect(koreanText('Invalid password')).toBe('Invalid password')
  })

  it('keeps the device operation and code in front of an error', () => {
    expect(koreanText('worktree.create: cannot tell whether the request was handled.')).toBe(
      'worktree.create: 요청이 처리됐는지 알 수 없다.',
    )
    expect(koreanText('git.status: device_error: Choose the project folder again.')).toBe(
      'git.status: device_error: 프로젝트 폴더를 다시 선택하세요.',
    )
    expect(koreanText('terminal.send: device_error: Check the terminal before sending your message again.')).toBe(
      'terminal.send: device_error: 메시지를 다시 보내기 전에 터미널을 확인하세요.',
    )
    expect(
      koreanText(
        'a.b: Unknown message: (root) Invalid ISO date; body.kind Invalid input: expected string, received null',
      ),
    ).toBe(
      'a.b: 모르는 메시지: (root) 잘못된 ISO 날짜; body.kind 잘못된 입력: 예상 타입은 string, 받은 타입은 null입니다',
    )
    expect(koreanText("Error invoking remote method 'browser:x': Error: Not connected yet.")).toBe(
      "Error invoking remote method 'browser:x': Error: 아직 이어지지 않았다.",
    )
    expect(koreanText('git.push: failed: remote: Permission denied')).toBe(
      'git.push: failed: remote: Permission denied',
    )
  })

  it('translates the message after the workflow step, the device operation or the desktop channel', () => {
    expect(koreanText('Model(node-1): There is no earlier agent step')).toBe('Model(node-1): 앞선 에이전트 단계가 없다')
    expect(koreanText('n(a): The wait time is not valid: done')).toBe('n(a): 기다릴 시간이 잘못됐다: done')
    expect(koreanText('Deploy(a): exit code 1')).toBe('Deploy(a): exit code 1')
    expect(koreanText('git.push: failed: remote: Permission denied')).toBe(
      'git.push: failed: remote: Permission denied',
    )
    expect(koreanText("Error invoking remote method 'x': Error: Choose the project folder again.")).toBe(
      "Error invoking remote method 'x': Error: 프로젝트 폴더를 다시 선택하세요.",
    )
    expect(koreanText('a.b: Unknown message: body.kind Invalid input: expected string, received null')).toBe(
      'a.b: 모르는 메시지: body.kind 잘못된 입력: 예상 타입은 string, 받은 타입은 null입니다',
    )
  })

  it('translates local approval, project and terminal errors without translating folder names', () => {
    expect(koreanText('Approval unavailable')).toBe('지금은 승인할 수 없습니다. 승인 요청을 다시 확인하세요.')
    expect(koreanText('Turn on app control in Pitter settings on that computer.')).toBe(
      '해당 컴퓨터에서 Pitter 설정을 열고 앱 제어를 켜세요.',
    )
    expect(koreanText('Open this folder in Pitter and try again: /tmp/Check the message and try again.')).toBe(
      'Pitter에서 다음 폴더를 열고 다시 시도하세요. /tmp/Check the message and try again.',
    )
    expect(koreanText('An agent is running in this terminal. Nothing was typed.')).toBe(
      '이 터미널에서 에이전트가 실행 중입니다. 입력하지 않았다.',
    )
  })

  it('keeps the host in a terminal error and leaves unrelated output alone', () => {
    expect(koreanText('Mac: Typing failed. Check the terminal before trying again.')).toBe(
      'Mac: 입력하지 못했습니다. 다시 시도하기 전에 터미널을 확인하세요.',
    )
    expect(koreanText('Mac: Check the terminal list before trying again.')).toBe(
      'Mac: 다시 시도하기 전에 터미널 목록을 확인하세요.',
    )
    expect(koreanText('Mac: Choose the project folder again.')).toBe('Mac: Choose the project folder again.')
  })

  it('answers quickly for long text that almost fits a message', () => {
    const almost = KOREAN_TEXT.filter(([e]) => e.includes('{0')).map(([e]) => {
      const [start = '', ...rest] = e.split(/\{\d+\*?\}/)
      return (start + `${rest.join('x')}x`.repeat(4000)).slice(0, 3999) + '\u0001'
    })
    const at = performance.now()
    for (const text of [...almost, '('.repeat(4000), 'a.'.repeat(2000), 'a b; '.repeat(800)]) koreanText(text)
    // Takes about 0.2 seconds. With backtracking it took minutes.
    expect(performance.now() - at).toBeLessThan(5000)
  })

  it('translates only the label of a review reply', () => {
    expect(koreanReviewLabel('[Fix round 2 → Bob]\nChoose the project folder again.')).toBe(
      '[수정 2차 → Bob]\nChoose the project folder again.',
    )
    expect(koreanReviewLabel('[Re-review passed]\nok')).toBe('[재검수 통과]\nok')
    expect(koreanReviewLabel('see [Re-review passed]\nok')).toBe('see [Re-review passed]\nok')
  })

  it('words a workflow notice in the language of the notified device', () => {
    const a = { kind: 'phone' as const, detail: 'Alice reached its limit, so the work went to Bob.', tag: 'n' }
    expect(alertText('ko', a).body).toBe('Alice의 한도가 차서 Bob에게 넘겼어요.')
    expect(alertText('en', a).body).toBe(a.detail)
    expect(alertText('ko', { ...a, detail: 'Deploy is out' }).body).toBe('Deploy is out')
  })
})
