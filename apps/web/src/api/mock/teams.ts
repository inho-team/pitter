import { DEFAULT_ASSISTANT } from '@pitter/protocol'
import {
  DEFAULT_PERSONALITY,
  workflowTemplate,
  type Member,
  type Team,
  type TeamsSnapshot,
  type Ticket,
  type Workflow,
  type WorkflowRun,
  type WorkflowsSnapshot,
} from '@pitter/protocol'

const koreanTickets: Record<number, [string, string]> = {
  40: ['0.3.1 변경 사항과 기기별 설치 결과 정리', '배포'],
  42: ['중복된 패키지 의존성 정리', '화면'],
  44: ['Windows에서 동시 작업 수 확인', 'Windows'],
  41: ['화면별 미확인 항목 점검', '화면'],
  45: ['편집기에서 전체 검색과 바꾸기 확인', '편집기'],
  46: ['위키 변경 내역과 묶음 정리', '위키'],
  43: ['데스크톱 검사 결과 검토', '화면'],
  37: ['하위 폴더에서 MSVC 실행 파일 찾기', 'Windows'],
  38: ['데스크톱 검사 결과 기록', '화면'],
}

export function mockTickets(lang: 'ko' | 'en' = 'en'): Ticket[] {
  const k = (
    number: number,
    title: string,
    tag: string,
    assigneeId: string | null,
    status: Ticket['status'],
    order: number,
    link = '',
  ): Ticket => ({
    id: `k${number}`,
    number,
    title: lang === 'ko' ? (koreanTickets[number]?.[0] ?? title) : title,
    body: '',
    tag: lang === 'ko' ? (koreanTickets[number]?.[1] ?? tag) : tag,
    status,
    assigneeId,
    link,
    order,
    createdAt: number,
    updatedAt: number,
  })
  return [
    k(40, 'Record 0.3.1 release notes and Mac mini · file server install results', 'Release', 'm1', 'progress', 0),
    k(42, 'Clean up crate dependencies', 'GUI', 'm4', 'progress', 1),
    k(44, 'Hands-on Windows check for orchestration tier slots', 'Windows', 'm5', 'progress', 2),
    k(41, 'Verify open hands-on items in GUI plans 1·3–7', 'GUI', null, 'todo', 0),
    k(45, 'Editor plan 5 — hands-on check of repo search · replace', 'Editor', null, 'todo', 1),
    k(46, 'Review and tidy wiki branches · bundles', 'Wiki', 'm6', 'todo', 2),
    k(43, 'Review desktop 3b results', 'GUI', 'm3', 'review', 0, 'PR #52'),
    k(37, 'Find MSVC runtime DLLs recursively', 'Windows', 'm2', 'done', 0),
    k(38, 'Record desktop 3b results', 'GUI', 'm3', 'done', 1),
  ]
}

/** 시안 2.3절 팀·팀원. 서하·도윤은 위 세션에 묶는다. */
export function mockTeams(lang?: 'ko' | 'en'): TeamsSnapshot {
  const p = DEFAULT_PERSONALITY
  const m = (
    id: string,
    name: string,
    color: string,
    role: string,
    engine: Member['engine'],
    extra: Partial<Member> = {},
  ): Member => ({
    id,
    name,
    color,
    role,
    engine,
    personality: p,
    instructions: `You are ${name}.`,
    createdAt: Number(id.slice(1)),
    ...extra,
  })
  const members = [
    m(
      'm1',
      lang === 'en' ? 'Seoha' : '서하',
      '#D0694A',
      lang === 'ko' ? '릴리스 매니저' : 'Release manager',
      'claude',
      {
        session: { hostId: 'mac', worktreeId: 'k-1', sessionId: 'a1' },
      },
    ),
    m('m2', lang === 'en' ? 'Taeo' : '태오', '#4B76D1', lang === 'ko' ? '빌드 엔지니어' : 'Build engineer', 'claude'),
    m('m3', lang === 'en' ? 'Harin' : '하린', '#348F63', lang === 'ko' ? '품질 관리' : 'QA', 'antigravity'),
    m(
      'm4',
      lang === 'en' ? 'Minjae' : '민재',
      '#8455C9',
      lang === 'ko' ? '백엔드 개발자' : 'Backend developer',
      'claude',
    ),
    m(
      'm5',
      lang === 'en' ? 'Doyun' : '도윤',
      '#5B6675',
      lang === 'ko' ? 'Windows 엔지니어' : 'Windows engineer',
      'codex',
      {
        session: { hostId: 'mini', worktreeId: 's-main', sessionId: 'a2' },
      },
    ),
    m('m6', lang === 'en' ? 'Jian' : '지안', '#B8507A', lang === 'ko' ? '문서 검토자' : 'Docs reviewer', 'claude'),
  ]
  const t = (id: string, name: string, color: Team['color'], memberIds: string[], leadId: string): Team => ({
    id,
    name,
    color,
    owns: '',
    memberIds,
    leadId,
    defaultSpace: { hostId: 'mac', worktreeId: 'k-main' },
    pickUp: 'label',
    workflow: 'review',
    createdAt: Number(id.slice(1)),
  })
  return {
    teams: [
      t('t1', 'Release', 'purple', ['m1', 'm2', 'm3'], 'm1'),
      t('t2', 'Platform', 'blue', ['m4', 'm5'], 'm4'),
      t('t3', 'Docs', 'green', ['m6'], 'm6'),
    ],
    members: [...members, DEFAULT_ASSISTANT],
    assistantBot: DEFAULT_ASSISTANT,
  }
}

export function mockWorkflows(members: Member[]): WorkflowsSnapshot {
  const people = (ids: string[]) => ids.flatMap((id) => members.filter((m) => m.id === id))
  const now = Date.now()
  const release: Workflow = {
    id: 'wf-release',
    scope: 'team',
    ownerId: 't1',
    on: true,
    updatedAt: now,
    ...workflowTemplate('team', 'release', people(['m1', 'm2', 'm3'])),
  }
  const routine: Workflow = {
    id: 'wf-routine',
    scope: 'member',
    ownerId: 'm1',
    on: true,
    updatedAt: now,
    ...workflowTemplate('member', 'routine', people(['m1', 'm6'])),
  }
  const run = (
    over: Partial<Exclude<WorkflowRun, { kind: 'dag' }>> & Pick<WorkflowRun, 'id' | 'workflowId' | 'number'>,
  ): WorkflowRun => ({
    trigger: 'PIT-40 · status',
    ticketId: 'k40',
    status: 'done',
    steps: {},
    startedAt: now,
    ...over,
  })
  return {
    workflows: [release, routine],
    runs: [
      run({
        id: 'run-10',
        workflowId: 'wf-release',
        number: 10,
        status: 'waiting',
        steps: { n1: 'done', n2: 'done', n3: 'done', n4: 'done', n5: 'done', n6: 'waiting' },
        need: { nodeId: 'n6', prompt: 'Approve the release?', options: ['Approve', 'Reject'] },
        startedAt: now - 2 * 3600_000,
      }),
      run({
        id: 'run-11',
        sessions: [{ hostId: 'mac', worktreeId: 'k-1', sessionId: 'a1', memberId: 'm1', nodeId: 'a1' }],
        workflowId: 'wf-release',
        number: 11,
        steps: Object.fromEntries(release.nodes.map((n) => [n.id, 'done'])),
        startedAt: now - 26 * 3600_000,
        endedAt: now - 26 * 3600_000 + 18 * 60_000,
      }),
      run({
        id: 'run-12',
        workflowId: 'wf-release',
        number: 12,
        status: 'running',
        steps: { n1: 'done', n2: 'running' },
        startedAt: now - 4 * 60_000,
      }),
      run({
        id: 'run-r3',
        workflowId: 'wf-routine',
        number: 3,
        status: 'running',
        trigger: 'PIT-44 · assigned',
        ticketId: 'k44',
        steps: { a1: 'done', a2: 'done', a3: 'running' },
        startedAt: now - 6 * 60_000,
      }),
    ],
  }
}
