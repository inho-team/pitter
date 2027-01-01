import type { Frame, Page } from '@playwright/test'
import type { AppGoal, Persona } from '@pitter/qa-engine'
import { scenarios } from '../../../src/demo/scenarios.js'

/** Slow 3G needs minutes to load the app. */
const OPEN_MS = 600_000

/**
 * Shows the app alone. The demo shell around it names the scenario and offers other ones, which would tell the
 * persona what is being tried. The app refuses to run outside a frame, so an empty page holds one of full size.
 */
async function openApp(
  page: Page,
  demo: string,
  key: string,
  persona: Persona,
  theme: Persona['theme'],
): Promise<Frame> {
  const scenario = scenarios.find((item) => item.key === key)
  if (!scenario) throw new Error(`Unknown demo scenario: ${key}`)
  const query = new URLSearchParams({
    ...scenario.query,
    mock: '1',
    demoFrame: '1',
    scenario: key,
    lang: persona.lang,
    theme,
    skin: 'navy',
    ...(persona.input === 'touch' ? { device: '1' } : {}),
  })
  const holder = new URL('persona', demo).href
  const src = new URL(`frame.html?${query}`, demo).href.replaceAll('&', '&amp;')
  const body = `<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><title>App</title>
<style>html,body,iframe{margin:0;width:100%;height:100%;border:0;display:block;overflow:hidden}</style><iframe src="${src}"></iframe>`
  await page.route(holder, (route) => route.fulfill({ contentType: 'text/html; charset=utf-8', body }))
  await page.goto(holder, { waitUntil: 'commit' })
  const element = page.locator('iframe')
  await element.contentFrame().locator('[data-agent-pane]').first().waitFor({ timeout: OPEN_MS })
  // The app fills in some places about two seconds after it starts.
  await page.waitForTimeout(3000)
  await element.focus()
  return (await (await element.elementHandle())!.contentFrame())!
}

type Goal = { scenario: string; wish: string; reached(app: Frame): Promise<boolean> }

const log = (app: Frame) => app.getByRole('log').first()
const says = async (app: Frame, text: string) => (await log(app).filter({ hasText: text }).count()) > 0
const shows = (app: Frame, selector: string) => app.locator(selector).first().isVisible()

const TICKET = '로그인 화면 오타 고치기'

// The wishes are Korean because the personas are. Each check looks at the app, not at what the persona says.
const GOALS = {
  'approve-caption': {
    scenario: 'tour',
    wish: '봇이 쓴 영상 소개 문구를 읽어 보고, 괜찮으면 초안으로 저장하고 싶어요.',
    reached: (app) => says(app, '영상 소개를 초안에 담았어요'),
  },
  'waiting-work': {
    scenario: 'questions',
    wish: '“업로드 검사 오류 수정”이라는 일이 내 답을 기다린다고 들었어요. 그 대화를 찾아서 열고 싶어요.',
    reached: async (app) => (await app.getByRole('tab', { name: /도윤/, selected: true }).count()) > 0,
  },
  'server-files': {
    scenario: 'questions',
    wish: '“운영 웹” 서버에 접속해서 어떤 파일이 있는지 보고 싶어요. 암호를 물어보면 demo라고 답하면 된대요.',
    reached: (app) => shows(app, '[data-side=remote] [data-name=app]'),
  },
  'new-ticket': {
    scenario: 'questions',
    wish: `“${TICKET}”라는 티켓을 새로 만들고, 다른 탭에 갔다 와도 그대로 있는지 확인하고 싶어요.`,
    reached: async (app) => (await app.locator('[data-ticket]').filter({ hasText: TICKET }).count()) > 0,
  },
  'answer-questions': {
    scenario: 'questions',
    wish: '봇이 안내서를 만들다가 나에게 물어본 게 있대요. 답해 주고 완성된 안내서를 받고 싶어요.',
    reached: async (app) => (await says(app, '새 대화를 여세요')) || (await says(app, '팀을 만드세요')),
  },
  'first-message': {
    scenario: 'empty',
    wish: '이번에 배포한 새 버전에서 바뀐 점을 알리는 글을 봇에게 써 달라고 하고, 초안을 받고 싶어요.',
    reached: (app) => says(app, '대기 중인 메시지를 보낼 때 첨부 파일도'),
  },
  'bright-theme': {
    scenario: 'changes',
    wish: '화면이 어두워서 글씨가 잘 안 보여요. 밝은 화면으로 바꾸고 싶어요.',
    reached: (app) => shows(app, 'html.light'),
  },
} satisfies Record<string, Goal>
type GoalId = keyof typeof GOALS

/** At most two each, because every step is a call to a model. A shared goal shows what only one persona trips over. */
const PLAN: Record<string, readonly { id: GoalId; theme?: Persona['theme'] }[]> = {
  newbie_ko: [{ id: 'approve-caption' }, { id: 'waiting-work' }],
  power_dev: [{ id: 'server-files' }, { id: 'new-ticket' }],
  mobile_3g: [{ id: 'answer-questions' }, { id: 'first-message' }],
  // Contrast and the focus mark are measured in both themes. The second goal starts in the dark one.
  a11y_large: [{ id: 'approve-caption', theme: 'light' }, { id: 'bright-theme' }],
}

export function goalsOf(persona: Persona, demo: string): AppGoal[] {
  const plan = PLAN[persona.id]
  if (!plan) throw new Error(`No goals for ${persona.id}`)
  return plan.map(({ id, theme = persona.theme }) => {
    const { scenario, wish, reached } = GOALS[id]
    return { id, wish, theme, reached, open: (page) => openApp(page, demo, scenario, persona, theme) }
  })
}
