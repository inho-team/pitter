import { RefinePrompt } from '@pitter/protocol'

/** Deterministic preview for the web mock and simulator proxy. Neither may invoke a local CLI. */
export function mockPrompt(input: unknown) {
  const parsed = RefinePrompt.safeParse(input)
  if (!parsed.success) return null
  const { language, text } = parsed.data
  return language === 'ko'
    ? `목표: ${text}\n범위: 요청한 화면만 변경합니다.\n유형: 기능 개선\n확인 방법: 변경 전후의 화면을 비교합니다.\n사용자 결정: 범위를 확인해 주세요.`
    : `Goal: ${text}\nScope: Only the requested screen\nType: Feature\nVerification: Compare the screen before and after the change.\nUser decisions: Confirm the scope.`
}
