import type { CaptureStep, DesignSize } from '@pitter/protocol'
import type { QaView } from '@pitter/qa-engine'

// The demo shell always gives its frame one of these two sizes.
const DESKTOP: DesignSize = { width: 1440, height: 900 }
const PHONE: DesignSize = { width: 390, height: 844 }
const BOTH = [DESKTOP, PHONE]

const CHAT = 'loc=css:[data-agent-pane]'
/** The app fills in the status bar two seconds after it starts. This is the last item to appear. */
const STATUS_BAR = 'loc=css:.status-tool [aria-label^="에이전트 업데이트"]'

type Screen = {
  id: string
  /** A key in src/demo/scenarios.ts. */
  scenario: string
  sizes: DesignSize[]
  /** The screen is open once this element is visible. */
  ready?: string
  steps?: CaptureStep[]
  /** Why its pictures cannot be compared. All other checks still run. */
  noPixels?: string
}

const screens: Screen[] = [
  // The tour hides everything around the chat.
  { id: 'tour', scenario: 'tour', sizes: BOTH, ready: CHAT },
  { id: 'approval', scenario: 'approval', sizes: BOTH },
  { id: 'questions', scenario: 'questions', sizes: BOTH },
  { id: 'changes', scenario: 'changes', sizes: BOTH },
  { id: 'queue', scenario: 'queue', sizes: BOTH },
  { id: 'stream', scenario: 'stream', sizes: BOTH, noPixels: 'Repeated runs drew it differently' },
  // Phones show the same chat without the cleanup panel.
  { id: 'cleanup', scenario: 'cleanup', sizes: [DESKTOP] },
  { id: 'onboarding', scenario: 'onboarding', sizes: [PHONE], ready: 'loc=css:.kr input' },
  {
    // The unreadable form of #1000 opens only from here.
    id: 'db-connection',
    scenario: 'questions',
    sizes: [DESKTOP],
    steps: [
      { do: 'click', target: 'loc=role:button[name=설정]' },
      { do: 'click', target: 'loc=role:button[name=일반]' },
      { do: 'click', target: 'loc=role:checkbox[name=데이터베이스]' },
      { do: 'press', keys: 'Escape' },
      { do: 'click', target: 'loc=role:button[name=데이터베이스]' },
      { do: 'click', target: 'loc=css:.cn-heading .cn-icon' },
      { do: 'waitForSelector', target: 'loc=role:dialog[name=DB 연결 추가]' },
    ],
  },
]

export type View = Pick<QaView, 'screen' | 'size' | 'theme' | 'lang' | 'steps'> & {
  ready: string
  noPixels: string | undefined
  /** Query of the demo shell. */
  query: Record<string, string>
}

export const views: View[] = screens.flatMap(({ id, scenario, sizes, ready, steps = [], noPixels }) =>
  sizes.flatMap((size) =>
    (['dark', 'light'] as const).map((theme) => ({
      screen: id,
      size,
      theme,
      lang: 'ko' as const,
      steps,
      ready: ready ?? (size === PHONE ? CHAT : STATUS_BAR),
      noPixels,
      query: {
        demo: '1',
        scenario,
        viewport: size === PHONE ? 'mobile' : 'desktop',
        lang: 'ko',
        theme,
        skin: 'pitter',
      },
    })),
  ),
)
