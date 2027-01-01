import type { AgentItem, ClientMessage } from '@pitter/protocol'
import type { MockContext } from './context.js'
import { edits, localize, question } from './demo-chat.js'

function guideReply(lang: 'ko' | 'en', answers: import('@pitter/protocol').AgentAnswer[]) {
  const t = localize(lang)
  const second = (id: string) => answers.find((a) => a.questionId === id)?.optionIds.includes('1')
  const steps = second('readers')
    ? [
        t('팀을 만드세요.', 'Create a team.'),
        t('팀원을 초대하세요.', 'Invite your teammates.'),
        t('첫 공지에 팀의 목표와 이번 주 할 일을 적으세요.', 'Post your team goal and this week’s tasks.'),
        t('팀원에게 맡을 일을 댓글로 남겨 달라고 하세요.', 'Ask teammates to reply with the tasks they’ll take.'),
      ]
    : [
        t('새 대화를 여세요.', 'Open a new chat.'),
        t('무엇을 만들지, 누가 볼지 적으세요.', 'Describe what you need and who it’s for.'),
        t(
          '예를 들어 “신입 팀원에게 보낼 환영 인사를 써 줘”라고 보내세요.',
          'Try sending “Write a welcome note for a new teammate.”',
        ),
        t(
          '답변을 읽고 같은 대화에서 “두 문장으로 줄여 줘”처럼 수정을 요청하세요.',
          'Read the reply and follow up with “Shorten it to two sentences.”',
        ),
      ]
  const checklist = second('format')
  return steps.map((step, i) => (checklist ? '- [ ] ' : `${i + 1}. `) + step).join('\n')
}

export function demoReply(lang: 'ko' | 'en', text: string) {
  const t = localize(lang)
  if (!/릴리스|배포|release/i.test(text))
    return t(
      '이 데모에서는 릴리스 노트 예시를 볼 수 있어요. “릴리스 노트 초안 써 줘”라고 보내 보세요.',
      'This demo can show you sample release notes. Try “Draft release notes.”',
    )
  return [
    '## ' + t('릴리스 노트 초안', 'Release notes draft'),
    '',
    '- ' +
      t(
        '초안 승인 전에 대화에서 변경된 문장을 바로 검토할 수 있습니다.',
        'Review edits in the conversation before you choose Approve.',
      ),
    '- ' +
      t(
        '대기 중인 메시지를 보낼 때 첨부 파일도 함께 전송됩니다.',
        'Queued messages now include their attachments when sent.',
      ),
  ].join('\n')
}

function report(lang: 'ko' | 'en') {
  const t = localize(lang)
  const section = t('기기별 검사 결과', 'Checks by device')
  const table = t(
    '기기 | 검사 수 | 통과 | 실패 | 평균 응답 시간',
    'Device | Checks | Passed | Failed | Average response time',
  )
  return [
    '## ' + section,
    t('**세 기기**에서 진행한 검사 120개가 모두 통과했습니다.', 'All 120 checks passed on **three devices**.'),
    '| ' +
      table +
      ' |\n|---|---:|---:|---:|---:|\n| Desktop | 40 | 40 | 0 | 32 ms |\n| Tablet | 40 | 40 | 0 | 48 ms |\n| Phone | 40 | 40 | 0 | 55 ms |',
    '~~~ts\nconst passed = results.filter(result => result.status === "passed").length\nconsole.log(passed)\n~~~',
    '### ' + t('화면 너비별 확인 사항', 'Layout checks'),
    t(
      '- **390–430 px** · 표를 좌우로 밀어 마지막 열까지 읽을 수 있습니다.',
      '- **390–430 px** · Swipe across the table to read the last column.',
    ),
    t(
      '- **768–820 px** · 긴 코드 줄만 가로로 스크롤됩니다.',
      '- **768–820 px** · Long lines scroll inside the code block.',
    ),
    t(
      '- **1024–1440 px** · 표와 코드가 대화 영역 안에 표시됩니다.',
      '- **1024–1440 px** · The table and code fit inside the conversation.',
    ),
    t('다음 검사에서도 같은 기기와 화면 너비를 사용하세요.', 'Use the same devices and widths for the next check.'),
  ].join('\n\n')
}

function interrupted(items: AgentItem[]) {
  return items.flatMap((i): AgentItem[] =>
    i.tool?.state === 'running' ? [{ ...i, revision: i.revision + 1, tool: { ...i.tool, state: 'interrupted' } }] : [],
  )
}

function settle(item: AgentItem, selected: string): AgentItem {
  return { ...item, revision: item.revision + 1, approval: { ...item.approval!, state: 'resolved', selected } }
}

export function demoSender(ctx: MockContext) {
  if (!ctx.chat?.demo) return
  const chat = ctx.chat
  const { key, lang } = ctx.chat.demo
  const t = localize(lang)
  const ref = { v: 1, hostId: 'mac', sessionId: 'a1' } as const
  let timer: ReturnType<typeof setTimeout> | undefined
  let serial = 0
  function update(items: AgentItem[], working = false) {
    for (const item of items) {
      const index = chat.items.findIndex((i) => i.id === item.id)
      if (index < 0) chat.items.push(item)
      else chat.items[index] = item
    }
    chat.working = working
    ctx.emit({ ...ref, type: 'agent.items', items, removed: [], working, ...(ctx.queue ? { queue: ctx.queue } : {}) })
  }
  const answer = (text: string): AgentItem => ({ kind: 'assistant', id: 'result-' + ++serial, revision: 1, text })
  function stream() {
    const text = report(lang)
    let offset = chat.items.find((i) => i.id === 'stream')?.text?.length ?? 0
    const step = () => {
      offset = Math.min(text.length, offset + 16)
      update([{ kind: 'assistant', id: 'stream', revision: offset, text: text.slice(0, offset) }], offset < text.length)
      if (offset < text.length) timer = setTimeout(step, 140)
    }
    if (typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches) offset = text.length
    step()
  }
  return (m: ClientMessage): boolean => {
    if (!('sessionId' in m) || m.sessionId !== ref.sessionId || !('hostId' in m) || m.hostId !== ref.hostId)
      return false
    if (m.type === 'agent.detach') {
      clearTimeout(timer)
      return true
    }
    if (m.type === 'agent.attach') {
      clearTimeout(timer)
      if (key === 'loading') return true
      ctx.emit({
        ...ref,
        type: 'agent.snapshot',
        items: [...chat.items],
        working: chat.working,
        ...(ctx.queue ? { queue: ctx.queue } : {}),
      })
      if (chat.working && (key === 'stream' || key === 'stream-mobile')) stream()
      return true
    }
    if (m.type === 'agent.queue' && m.action.op === 'send' && ctx.queue) {
      const { messageId } = m.action
      const queued = ctx.queue.messages.find((entry) => entry.id === messageId)
      if (queued) {
        ctx.queue = { ...ctx.queue, messages: ctx.queue.messages.filter((entry) => entry.id !== messageId) }
        update(
          [{ kind: 'user', id: 'sent-' + messageId, revision: 1, text: queued.text, files: queued.files }],
          chat.working,
        )
      }
      ctx.emit({ v: 1, type: 'agent.done', reqId: m.reqId })
      return true
    }
    return respond(m)
  }
  /** The memory card and the composer's stop button end the same task, so both settle the card. */
  function lowMemory(item: AgentItem, optionId: string) {
    const settled = settle(item, optionId)
    if (optionId === 'yes')
      update([
        ...interrupted(chat.items),
        settled,
        answer(t('링크 검사를 중지해 메모리 2GB를 확보했습니다.', 'Stopped the link check and freed 2 GB of memory.')),
      ])
    else
      update(
        [
          settled,
          answer(
            t(
              '링크 검사를 계속합니다. 쓰지 않는 앱을 닫으면 메모리를 확보할 수 있습니다.',
              'The link check is still running. Close apps you aren’t using to free memory.',
            ),
          ),
        ],
        true,
      )
  }
  function approve(m: Extract<ClientMessage, { type: 'agent.approve' }>) {
    const item = chat.items.find((i) => i.id === m.itemId && i.revision === m.revision)
    if (!item?.approval || item.approval.state !== 'pending' || !item.approval.options.some((o) => o.id === m.optionId))
      return
    if (key === 'resources') return lowMemory(item, m.optionId)
    const resolved = settle(item, m.optionId)
    if (key === 'tour') {
      const approved = m.optionId === 'yes'
      update([
        resolved,
        answer(
          approved
            ? t(
                '영상 소개를 초안에 담았어요. 이 대화에서 다시 볼 수 있어요.\n\n해가 지고 파도 소리만 남는 시간',
                'Saved your video caption as a draft. You can read it again in this chat.\n\nAfter sunset, only the waves remain.',
              )
            : t('초안을 저장하지 않았어요.', 'The draft was not saved.'),
        ),
      ])
      if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('demo-decision', { detail: approved }))
    } else if (m.optionId === 'no') update([resolved, question(lang, true)], true)
    else if (key === 'sensitive')
      update([resolved, answer(t('예시 초안 12개를 삭제했습니다.', 'Removed 12 sample drafts.'))])
    else
      update([
        resolved,
        ...edits(),
        answer(
          t(
            '안내 문서 두 개에 첫 대화를 여는 방법을 추가했습니다.',
            'I added the steps for starting a chat to both guides.',
          ),
        ),
      ])
  }
  function respond(m: ClientMessage): boolean {
    const done = () => {
      if ('reqId' in m && m.reqId) ctx.emit({ v: 1, type: 'agent.done', reqId: m.reqId })
      return true
    }
    if (m.type === 'agent.approve') {
      approve(m)
      return done()
    }
    if (m.type === 'agent.answer') {
      const item = chat.items.find((i) => i.id === m.itemId && i.revision === m.revision)
      if (item?.ask?.state === 'pending') {
        const ask = { ...item.ask, state: 'resolved' as const, answers: m.answers }
        const reply =
          key === 'questions'
            ? guideReply(lang, m.answers)
            : t(
                '초안입니다. 새 대화를 열고 첫 메시지를 보내세요. 원본은 바꾸지 않았습니다.',
                'Draft: Open a new chat and send your first message. The original is unchanged.',
              )
        update([{ ...item, revision: item.revision + 1, ask }, answer(reply)])
      }
      return done()
    }
    if (m.type === 'agent.retryLimit') {
      const limit = chat.items.find((item) => item.id === m.itemId && item.retryLimit)
      if (limit) {
        update([
          {
            ...answer(t('링크 120개를 다시 검사했습니다. 모두 열립니다.', 'All 120 links opened on the second check.')),
            id: limit.id,
            revision: limit.revision + 1,
          },
        ])
      }
      return done()
    }
    if (m.type === 'agent.stop') {
      clearTimeout(timer)
      if (ctx.queue) ctx.queue = { ...ctx.queue, paused: true }
      const warning = key === 'resources' && chat.items.find((i) => i.approval?.state === 'pending')
      if (warning) {
        lowMemory(warning, 'yes')
        return done()
      }
      update([...interrupted(chat.items), answer(t('작업을 중지했습니다.', 'Stopped the task.'))])
      return done()
    }
    if (m.type === 'agent.send') {
      update(
        [{ kind: 'user', id: 'message-' + ++serial, revision: 1, text: m.text }, answer(demoReply(lang, m.text))],
        chat.working,
      )
      return done()
    }
    return false
  }
}
