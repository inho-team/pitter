import type { AgentItem, AgentQueue, AgentQuestion } from '@pitter/protocol'
import type { MockChat } from './chat-types.js'

export const localize = (lang: 'ko' | 'en') => (ko: string, en: string) => (lang === 'ko' ? ko : en)

export function edits(): AgentItem[] {
  return ['guide.md', 'quickstart.md'].map((label, i) => ({
    id: 'edit-' + i,
    revision: 1,
    kind: 'diff',
    label,
    text:
      label === 'guide.md'
        ? '@@ -1 +1 @@\n-Open the app.\n+Open Pitter and select New chat.'
        : '@@ -1 +1 @@\n-Send a message.\n+Type your first message and select Send.',
    activity: { edits: [{ path: label, added: 1, removed: 1 }] },
  }))
}

export function question(lang: 'ko' | 'en', redirect = false): AgentItem {
  const t = localize(lang)
  const choice = (id: string, text: string, labels: string[]): AgentQuestion => ({
    id,
    text,
    multi: false,
    skippable: false,
    options: labels.map((label, i) => ({ id: String(i), label })),
  })
  const questions = redirect
    ? [
        {
          ...choice('instead', t('대신 무엇을 할까요?', 'What should I do instead?'), []),
          free: {
            multiline: true,
            allowEmpty: false,
            placeholder: t('예를 들어 초안만 보여 달라고 요청하세요.', 'For example, ask to see a draft first.'),
          },
        },
      ]
    : [
        choice('readers', t('누가 읽을 문서인가요?', 'Who will read the guide?'), [
          t('처음 쓰는 사람', 'New users'),
          t('팀 관리자', 'Team leads'),
        ]),
        choice('format', t('어떤 형식으로 쓸까요?', 'Which format should I use?'), [
          t('단계별 안내', 'Walkthrough'),
          t('확인 목록', 'Checklist'),
        ]),
      ]
  return { kind: 'question', id: 'choices', revision: 1, ask: { state: 'pending', questions } }
}

const task = (name: string, input: string, state: 'running' | 'failed' | 'completed', output?: string): AgentItem => ({
  kind: 'tool',
  id: 'task',
  revision: 1,
  tool: { name, input, state, ...(output ? { output } : {}) },
})

function failedCheck(t: ReturnType<typeof localize>) {
  return task(
    'Bash',
    'pnpm check:links',
    'failed',
    t(
      'guide.md → intro.md · 대상 파일을 찾을 수 없습니다. 종료 코드 1',
      'guide.md → intro.md · Target file not found. Exit code 1',
    ),
  )
}

export function demoChat(key: string, lang: 'ko' | 'en', queue: AgentQueue): MockChat | undefined {
  const t = localize(lang)
  const user = (text: string): AgentItem => ({ kind: 'user', id: 'prompt', revision: 1, text })
  const answer = (text: string): AgentItem => ({ kind: 'assistant', id: 'reply', revision: 1, text })
  const chat = (items: AgentItem[], working = false): MockChat => ({ demo: { key, lang }, items, working })
  const guide = user(
    t('처음 대화를 여는 방법을 두 안내 문서에 추가해 주세요.', 'Explain how to start a chat in both guides.'),
  )
  const check = user(t('안내 문서의 링크를 검사해 주세요.', 'Check the links in the guides.'))
  switch (key) {
    case 'projects':
    case 'empty':
    case 'empty-list':
    case 'loading':
      return chat([])
    case 'tour':
      return chat(tourItems(t, user), true)
    case 'approval':
    case 'reject':
    case 'sensitive': {
      const sensitive = key === 'sensitive'
      const title = sensitive
        ? t('초안 12개를 영구 삭제할까요?', 'Permanently delete 12 drafts?')
        : t('안내 문서 두 개를 수정할까요?', 'Update both guides?')
      return chat(
        [
          sensitive ? user(t('지난달 초안을 정리해 주세요.', 'Clean up last month’s drafts.')) : guide,
          {
            kind: 'approval',
            id: 'review',
            revision: 1,
            ...(!sensitive && { activity: { edits: edits().flatMap((change) => change.activity?.edits ?? []) } }),
            approval: {
              state: 'pending',
              title,
              ...(sensitive
                ? {
                    reason: t(
                      '삭제하면 초안을 복구할 수 없습니다. 사본이 있는지 먼저 확인하세요.',
                      'These drafts cannot be recovered. Check for a backup first.',
                    ),
                    requiredPath: 'drafts/archive',
                  }
                : { detail: 'guide.md\nquickstart.md' }),
              options: [
                {
                  id: 'yes',
                  intent: 'allow_once',
                  destructive: sensitive,
                  label: sensitive ? t('영구 삭제', 'Delete permanently') : t('수정 승인', 'Approve edits'),
                },
                { id: 'no', intent: 'reject_once', label: t('거절', 'Decline') },
              ],
            },
          },
        ],
        true,
      )
    }
    case 'questions':
      return chat([user(t('시작 안내서를 써 주세요.', 'Write a getting started guide.')), question(lang)], true)
    case 'changes':
      return chat([
        guide,
        ...edits(),
        {
          kind: 'tool',
          id: 'pr',
          revision: 1,
          tool: { name: 'Bash', input: 'gh pr create', state: 'completed' },
          activity: {
            opened: [{ url: 'https://github.com/inho-team/pitter/pull/792', number: 792, provider: 'github' }],
          },
        },
        answer(t('두 문서에 대화를 여는 방법을 추가했습니다.', 'I added the steps to both guides.')),
      ])
    case 'stream':
    case 'stream-mobile':
      return chat(
        [
          user(
            t(
              '기기별로 검사 결과와 예제 코드를 정리해 주세요.',
              'Summarize the checks by device and include sample code.',
            ),
          ),
        ],
        true,
      )
    default:
      return taskChat()
  }
  function taskChat(): MockChat | undefined {
    switch (key) {
      case 'queue':
      case 'interrupt': {
        const texts = [
          t('표의 숫자도 확인해 주세요.', 'Check the numbers in the table.'),
          t('휴대폰에서 표가 잘리는지 확인해 주세요.', 'Check if the table fits on a phone.'),
          t('결과를 요약해 주세요.', 'Summarize the results.'),
        ]
        return {
          ...chat([check, task('Bash', 'pnpm check:links', 'running')], true),
          queue: { ...queue, messages: queue.messages.slice(0, 3).map((m, i) => ({ ...m, text: texts[i]! })) },
        }
      }
      case 'usage-limit':
        return chat([
          check,
          {
            kind: 'turn',
            label: 'failed',
            engine: 'Claude',
            recovery: 'off',
            id: 'limit',
            revision: 1,
            reason: 'usage_limit',
            retryLimit: true,
          },
        ])
      case 'subagent':
        return chat([
          check,
          answer(t('하린이 모바일 화면을 검토했습니다.', 'Harin reviewed the mobile layout.')),
          {
            ...task(
              'Agent',
              t('하린 · 작은 화면의 표와 링크', 'Harin · Tables and links on small screens'),
              'completed',
              t(
                '휴대폰에서 표를 좌우로 밀면 모든 열을 볼 수 있습니다. 링크 120개가 모두 열립니다.',
                'Swipe the table on a phone to see every column. All 120 links open.',
              ),
            ),
            childTurn: true,
          },
        ])
      case 'background':
        return chat(
          [
            check,
            answer(t('백그라운드에서 링크 120개를 검사하고 있습니다.', 'Checking 120 links in the background.')),
            task('Bash', 'pnpm check:links', 'running'),
          ],
          true,
        )
      case 'error':
        return chat([
          check,
          failedCheck(t),
          answer(
            t(
              '소개 문서로 가는 링크가 끊어졌습니다. 파일 이름을 확인하세요.',
              'The introduction link is broken. Check the file name.',
            ),
          ),
        ])
      case 'permission':
        return chat([
          user(t('검토 문서를 열어 주세요.', 'Open the review notes.')),
          task('Read', 'review.md', 'failed', t('읽기 권한이 없습니다.', 'Read access denied.')),
          answer(
            t(
              '검토 문서를 열지 못했습니다. 소유자에게 읽기 권한을 요청하세요.',
              'I couldn’t open the notes. Ask the owner for read access.',
            ),
          ),
        ])
      case 'reconnecting':
        return chat([check, answer(t('링크 120개 중 48개를 확인했습니다.', 'I checked 48 of 120 links.'))])
      case 'cleanup':
        return chat([
          user(t('저장 공간을 확인해 주세요.', 'Check free space.')),
          answer(
            t(
              '남은 공간이 2GB입니다. 병합된 작업을 검토하고 필요 없는 항목만 정리하세요.',
              'Only 2 GB remains. Review merged work before removing anything.',
            ),
          ),
        ])
      case 'resources':
        return chat([check, task('Bash', 'pnpm check:links', 'running'), lowMemory(t)], true)
    }
  }
}

function lowMemory(t: ReturnType<typeof localize>): AgentItem {
  return {
    kind: 'approval',
    id: 'review',
    revision: 1,
    approval: {
      state: 'pending',
      title: t('메모리가 부족합니다. 링크 검사를 중지할까요?', 'Memory is low. Stop the link check?'),
      description: t(
        '16GB 중 15.6GB를 사용하고 있습니다. 중지하면 2GB를 확보할 수 있습니다.',
        '15.6 of 16 GB is in use. Stopping frees 2 GB.',
      ),
      options: [
        { id: 'yes', intent: 'allow_once', label: t('중지하고 2GB 확보', 'Stop and free 2 GB') },
        { id: 'no', intent: 'reject_once', label: t('계속 검사', 'Keep checking') },
      ],
    },
  }
}

function tourItems(t: ReturnType<typeof localize>, user: (text: string) => AgentItem): AgentItem[] {
  return [
    user(
      t('해 질 무렵 바다를 찍은 영상에 쓸 한 줄 소개를 써 주세요.', 'Write a caption for my sunset video by the sea.'),
    ),
    {
      kind: 'approval',
      id: 'review',
      revision: 1,
      approval: {
        state: 'pending',
        title: t('이 대화에 영상 소개 초안을 남길까요?', 'Keep this video caption draft in the chat?'),
        detail: t('해가 지고 파도 소리만 남는 시간', 'After sunset, only the waves remain.'),
        options: [
          { id: 'yes', intent: 'allow_once', label: t('초안 승인', 'Approve draft') },
          { id: 'no', intent: 'reject_once', label: t('건너뛰기', 'Skip') },
        ],
      },
    },
  ]
}
