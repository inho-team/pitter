import { mockTerminalId } from './terminal-ids.js'
import type { AgentItem, AgentSummary, HostSummary, TreeRepo } from '@pitter/protocol'
import { type HostUsage } from '@pitter/protocol'

/** 시안 4.9절 값. 리셋 시각은 지금 기준으로 만든다. */
export function mockUsage(hostId: string): HostUsage {
  const now = Date.now()
  const w = (kind: 'session' | 'weekly', usedPercent: number, inMin: number, resetText?: string) => ({
    kind,
    usedPercent,
    resetsAt: now + inMin * 60_000,
    ...(resetText ? { resetText } : {}),
  })
  if (hostId === 'mac')
    return {
      hostId,
      engines: [
        {
          engine: 'claude',
          status: 'ok',
          updatedAt: now,
          plan: 'max_5x',
          windows: [w('session', 62, 72), w('weekly', 41, 4000, 'Thu 9:00 AM')],
        },
        {
          engine: 'codex',
          status: 'ok',
          updatedAt: now,
          plan: 'pro',
          windows: [w('session', 28, 180), w('weekly', 55, 5000, 'Fri 12:00 AM')],
        },
        {
          engine: 'antigravity',
          status: 'ok',
          updatedAt: now,
          windows: [w('session', 26, 200), w('weekly', 17, 6000)],
        },
      ],
    }
  if (hostId === 'win')
    return {
      hostId,
      engines: [
        {
          engine: 'codex',
          status: 'ok',
          updatedAt: now,
          plan: 'pro',
          windows: [w('session', 46, 95), w('weekly', 64, 2900)],
        },
      ],
    }
  return {
    hostId,
    engines: [
      {
        engine: 'claude',
        status: 'ok',
        updatedAt: now,
        plan: 'max_20x',
        windows: [w('weekly', 23, 4000, 'Thu 8:00 AM')],
      },
      { engine: 'codex', status: 'error', error: 'GET usage failed: 401 Unauthorized', windows: [] },
    ],
  }
}

// 화면 확인용 가짜 서버(?mock=1). 시안 비교 캡처에 쓰는 예시 데이터.
export const hosts: HostSummary[] = [
  {
    id: 'mac',
    name: 'MacBook',
    isLocal: true,
    state: 'connected',
    terminalLaunch: 'draft-and-submit',
    appVersion: '1.4.310',
    verified: true,
  },
  {
    id: 'mini',
    name: 'Mac mini',
    isLocal: false,
    state: 'connected',
    appVersion: '1.4.295',
    verified: true,
    daemon: {
      state: 'connected',
      terminals: false,
      screen: { enabled: true, permission: { screen: true, input: false } },
    },
  },
  {
    id: 'win',
    name: 'Windows PC',
    isLocal: false,
    state: 'connected',
    appVersion: '1.4.314',
    verified: true,
    daemon: { state: 'connected', update: 'available' },
  },
]
export const trees: Record<string, TreeRepo[]> = {
  mac: [
    {
      id: 'krill',
      name: 'pitter',
      worktrees: [
        {
          id: 'k-main',
          rootPath: '/project',
          branch: 'main',
          isMain: true,
          displayName: 'main',
          terminals: [{ id: mockTerminalId(1), title: 'zsh · st' }],
        },
        {
          id: 'k-1',
          rootPath: '/projects/pitter/worktrees/release-0.3.1-result',
          branch: 'docs/release-0.3.1-result',
          isMain: false,
          displayName: 'docs/release-0.3.1-result',
          terminals: [],
        },
        {
          id: 'k-2',
          branch: 'feat/pitter-desktop-workspace',
          isMain: false,
          displayName: 'feat/pitter-desktop-workspace',
          terminals: [{ id: mockTerminalId(2), title: 'cargo build' }],
        },
        {
          id: 'k-3',
          branch: 'feat/desktop-tabs',
          isMain: false,
          displayName: 'feat/desktop-tabs',
          terminals: [],
          parentId: 'k-2',
          pinned: true,
        },
      ],
    },
  ],
  mini: [
    {
      id: 'st',
      name: 'st',
      worktrees: [{ id: 's-main', branch: 'master', isMain: true, displayName: 'master', terminals: [] }],
    },
  ],
  win: [
    {
      id: 'app',
      name: 'app',
      worktrees: [
        {
          id: 'w-main',
          branch: 'main',
          isMain: true,
          displayName: 'main',
          terminals: [
            { id: 'krill:w1', title: 'PowerShell' },
            { id: 'krill:w2', title: 'pnpm test', ended: true },
          ],
        },
      ],
    },
    {
      id: 'krill',
      name: 'pitter',
      kind: 'krill',
      worktrees: [
        {
          id: 'krill:old',
          branch: '',
          isMain: false,
          displayName: 'old',
          terminals: [{ id: 'krill:w3', title: 'claude' }],
        },
      ],
    },
  ],
}

export const sessions: AgentSummary[] = [
  {
    hostId: 'mac',
    sessionId: 'a1',
    worktreeId: 'k-1',
    agent: 'claude',
    status: 'working',
    title: 'Summarize the 0.3.1 release notes',
    lastMessage: 'Reading git log v0.3.0..v0.3.1',
    model: 'opus',
    effort: 'medium',
    updatedAt: 2,
  },
  {
    hostId: 'mini',
    sessionId: 'a2',
    worktreeId: 's-main',
    agent: 'codex',
    status: 'attention',
    title: 'Fix flaky upload test',
    lastMessage: 'Allow running pnpm test?',
    updatedAt: 1,
  },
]
/** 시안 2.3절 티켓. 담당은 mockTeams의 팀원 id(m1 서하 … m6 지안). */
export const conversation: AgentItem[] = [
  {
    id: 'u1',
    revision: 1,
    kind: 'user',
    text: 'Summarize the 0.3.1 release notes and list the plans that landed in main',
  },
  {
    id: 'a1',
    revision: 1,
    kind: 'assistant',
    text: 'Summarized from tag v0.3.1 (e3fa6b8d). Four crates and nine plans are in main.',
  },
  { id: 't1', revision: 1, kind: 'tool', tool: { name: 'Bash', input: 'git log v0.3.0..v0.3.1', state: 'completed' } },
  {
    id: 'a2',
    revision: 1,
    kind: 'assistant',
    text: 'Items still needing hands-on checks are filed as PIT-41 and PIT-44 on the right.',
  },
]

/** 시안 4.11·4.12의 견본 워크플로우와 실행 기록(#12 In progress, #11 Done, #10 Needs you). */
/** 가짜 VAPID 공개키(65바이트). */
export const MOCK_VAPID = 'B' + 'A'.repeat(86)

/** 가짜 서버의 원격 관리 PIN. */
export const MOCK_PIN = '123456'
