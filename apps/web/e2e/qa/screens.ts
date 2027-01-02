import type { CaptureStep, DesignSize } from '@pitter/protocol'
import type { QaView } from '@pitter/qa-engine'

// The demo shell gives its frame the first or the last of these sizes. openView makes the frame smaller for the other.
const DESKTOP: DesignSize = { width: 1440, height: 900 }
const LAPTOP: DesignSize = { width: 1280, height: 800 }
const PHONE: DesignSize = { width: 390, height: 844 }
const DESKTOPS = [DESKTOP, LAPTOP]
const ALL = [...DESKTOPS, PHONE]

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
}

const screens: Screen[] = [
  // The tour hides everything around the chat.
  { id: 'tour', scenario: 'tour', sizes: ALL, ready: CHAT },
  { id: 'approval', scenario: 'approval', sizes: ALL },
  { id: 'questions', scenario: 'questions', sizes: ALL },
  { id: 'changes', scenario: 'changes', sizes: ALL },
  { id: 'queue', scenario: 'queue', sizes: ALL },
  { id: 'stream', scenario: 'stream', sizes: ALL },
  // Phones show the same chat without the cleanup panel.
  { id: 'cleanup', scenario: 'cleanup', sizes: DESKTOPS },
  { id: 'onboarding', scenario: 'onboarding', sizes: [PHONE], ready: 'loc=css:.kr input' },
  {
    // The unreadable form of #1000 opens only from here.
    id: 'db-connection',
    scenario: 'questions',
    sizes: DESKTOPS,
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
  /** Query of the demo shell. */
  query: Record<string, string>
}

export const views: View[] = screens.flatMap(({ id, scenario, sizes, ready, steps = [] }) =>
  sizes.flatMap((size) =>
    (['dark', 'light'] as const).map((theme) => ({
      screen: id,
      size,
      theme,
      lang: 'ko' as const,
      steps,
      ready: ready ?? (size === PHONE ? CHAT : STATUS_BAR),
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
