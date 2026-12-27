import * as z from 'zod'

export const DraftName = z.enum(['task_request', 'completion_report', 'pr_body', 'handoff'])
export type DraftName = z.infer<typeof DraftName>
export const DraftScope = z.enum(['personal', 'workspace', 'project'])
export type DraftScope = z.infer<typeof DraftScope>
export const StarterDraft = z.strictObject({
  language: z.enum(['ko', 'en']),
  style: z.enum(['brief', 'detailed']),
  body: z.string().max(16000),
})
export type StarterDraft = z.infer<typeof StarterDraft>
export const DraftLayers = z.partialRecord(DraftScope, z.partialRecord(DraftName, StarterDraft))
export type DraftLayers = z.infer<typeof DraftLayers>
export const DraftTarget = z.union([
  z.strictObject({ host: z.string().min(1), project: z.string().min(1) }),
  z.strictObject({ host: z.string().min(1), worktree: z.string().min(1) }),
  z.strictObject({ personal: z.literal(true) }),
])
export type DraftTarget = z.infer<typeof DraftTarget>
export const DraftEdit = z.strictObject({
  target: DraftTarget,
  name: DraftName,
  scope: DraftScope,
  approved: z.literal(true),
  previous: StarterDraft.nullable(),
  draft: StarterDraft.nullable(),
})
export type DraftEdit = z.infer<typeof DraftEdit>

const evidence = {
  en: [
    'Investigation: Code locations and sources, and what you could not confirm',
    'Bug fix: The failure before the fix and the pass after it',
    'Feature: The behavior that you observed where it really runs',
    'Refactoring: The behavior that you pinned before the change, compared with the result after it',
    'Performance: The baseline, the value after the change, the spread of the runs and the bottleneck (include the run count)',
  ],
  ko: [
    '조사: 코드 위치와 출처, 확인하지 못한 사항',
    '버그 수정: 수정 전 실패 출력 → 수정 후 통과 출력',
    '기능: 실제 화면, 명령 또는 API에서 관찰한 동작',
    '리팩터링: 변경 전에 고정한 동작과 변경 후 결과의 비교',
    '성능: 기준값, 변경 후 값, 실행 횟수와 편차, 병목',
  ],
}

const drafts = {
  en: {
    task_request: [
      '# <Title>',
      '- Goal: <user outcome>',
      '- Type: <Investigation | Bug fix | Feature | Refactoring | Performance> · Evidence: <from pitter-work>',
      '- Scope: <allowed paths> · Exclude: <paths and contracts>',
      '- Checks: `<exact command>`',
      '- User decisions: "<exact words>" · <permissions and limits>',
      '- Follow the relevant section of `pitter skills get pitter-work`.',
    ],
    completion_report: [
      '## Result',
      '<Conclusion> · <measured, read from code or assumed>',
      '',
      '## Evidence (keep the relevant type)',
      ...evidence.en.map((x) => '- ' + x + ': <result>'),
      '- Checks: `<command>` → <result>',
      '- Skipped: `<command>` · <reason and alternative>',
      '- Open decisions: <questions>',
    ],
    pr_body: [
      '## What and why',
      '<Summary> · #<issue>',
      '',
      '## Changes',
      '- <module and change>',
      '',
      '## Evidence',
      '- `<check>` → <result>',
      '- <UI screenshot if applicable>',
      '',
      '## Out of scope',
      '- <follow-up>',
    ],
    handoff: [
      '# Handoff: <title>',
      '- State: <branch, worktree, commit>',
      '- Done: <items and evidence links>',
      '- Remaining: <blockers and attempts>',
      '- Next: <exact command and file>',
      '- Watch for: <what went wrong last time>',
    ],
  },
  ko: {
    task_request: [
      '# <제목>',
      '- 목표: <사용자가 원하는 결과>',
      '- 작업 유형: <조사 | 버그 수정 | 기능 | 리팩터링 | 성능> · 필수 증거: <pitter-work 표 참고>',
      '- 범위: <허용 경로> · 제외: <경로와 계약>',
      '- 검사 명령: `<정확한 명령>`',
      '- 사용자의 결정: "<원문>" · <허용 및 금지 범위>',
      '- `pitter skills get pitter-work`에서 해당 유형의 절차를 따르세요.',
    ],
    completion_report: [
      '## 결과',
      '<결론> · <측정, 코드 확인 또는 가정>',
      '',
      '## 증거 (해당 유형만 남기세요)',
      ...evidence.ko.map((x) => '- ' + x + ': <결과>'),
      '- 실행한 검사: `<명령>` → <결과>',
      '- 생략한 검사: `<명령>` · <이유와 대체 확인 방법>',
      '- 남은 결정: <질문>',
    ],
    pr_body: [
      '## 무엇을 왜 바꾸었나요?',
      '<요약> · #<이슈>',
      '',
      '## 변경 사항',
      '- <모듈과 변경 내용>',
      '',
      '## 증거',
      '- `<검사 명령>` → <결과>',
      '- <화면 변경 시 스크린샷>',
      '',
      '## 범위 밖의 작업',
      '- <후속 작업>',
    ],
    handoff: [
      '# 인계: <제목>',
      '- 현재 상태: <브랜치, 워크트리, 커밋>',
      '- 완료한 작업: <항목과 증거 위치>',
      '- 남은 작업: <막힌 이유와 시도한 방법>',
      '- 다음 단계: <정확한 명령과 파일>',
      '- 주의 사항: <이전 시도에서 잘못된 점>',
    ],
  },
}
const brief = {
  task_request: [1, 2, 3, 4, 5],
  completion_report: [1, 4, 5, 6, 7, 8, 9],
  pr_body: [1, 4, 7],
  handoff: [1, 2, 3, 4],
}
export function starter(
  name: DraftName,
  language: StarterDraft['language'] = 'en',
  style: StarterDraft['style'] = 'detailed',
): StarterDraft {
  const lines = drafts[language][name]
  return { language, style, body: (style === 'brief' ? brief[name].map((i) => lines[i]) : lines).join('\n') }
}
export function resolveDraft(layers: DraftLayers, name: DraftName, scope: DraftScope = 'project') {
  const scopes = DraftScope.options
  for (const source of scopes.slice(0, scopes.indexOf(scope) + 1).reverse()) {
    const draft = layers[source]?.[name]
    if (draft) return { source, draft }
  }
  return { source: 'default' as const, draft: starter(name) }
}
