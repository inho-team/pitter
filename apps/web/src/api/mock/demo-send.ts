import type { AgentItem, ClientMessage } from '@pitter/protocol'
import type { MockContext } from './context.js'
import { edits, localize, question } from './demo-chat.js'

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
    ...[390, 430, 768, 820, 1024, 1280, 1440].map(
      (width) =>
        '- **' +
        width +
        ' px** · ' +
        (width < 768
          ? t('표를 좌우로 밀어 모든 열을 읽을 수 있습니다.', 'Swipe across the table to see each column.')
          : t('표와 코드가 대화 영역 안에 표시됩니다.', 'The table and code fit inside the conversation.')),
    ),
    t('다음 검사에서도 같은 기기와 화면 너비를 사용하세요.', 'Use the same devices and widths for the next check.'),
  ].join('\n\n')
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
    return respond(m)
  }
  function respond(m: ClientMessage): boolean {
    const done = () => {
      if ('reqId' in m && m.reqId) ctx.emit({ v: 1, type: 'agent.done', reqId: m.reqId })
      return true
    }
    if (m.type === 'agent.approve') {
      const item = chat.items.find((i) => i.id === m.itemId && i.revision === m.revision)
      if (
        !item?.approval ||
        item.approval.state !== 'pending' ||
        !item.approval.options.some((o) => o.id === m.optionId)
      )
        return done()
      const resolved: AgentItem = {
        ...item,
        revision: item.revision + 1,
        approval: { ...item.approval, state: 'resolved', selected: m.optionId },
      }
      if (m.optionId === 'no') update([resolved, question(lang, true)], true)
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
      return done()
    }
    if (m.type === 'agent.answer') {
      const item = chat.items.find((i) => i.id === m.itemId && i.revision === m.revision)
      if (item?.ask?.state === 'pending') {
        const ask = { ...item.ask, state: 'resolved' as const, answers: m.answers }
        const reply =
          key === 'questions'
            ? t('선택한 대상과 형식에 맞춰 초안을 준비했습니다.', 'I prepared a draft for your audience and format.')
            : t('원본은 그대로 두고 새 지시를 기록했습니다.', 'I kept the original and noted your new instructions.')
        update([{ ...item, revision: item.revision + 1, ask }, answer(reply)])
      }
      return done()
    }
    if (m.type === 'agent.retryLimit') {
      update([
        answer(t('검사를 다시 시작했습니다. 링크 120개를 확인했습니다.', 'Retried the check and verified 120 links.')),
      ])
      return done()
    }
    if (m.type === 'agent.stop') {
      clearTimeout(timer)
      if (ctx.queue) ctx.queue = { ...ctx.queue, paused: true }
      const stopped = chat.items.flatMap((i): AgentItem[] =>
        i.tool?.state === 'running'
          ? [{ ...i, revision: i.revision + 1, tool: { ...i.tool, state: 'interrupted' } }]
          : [],
      )
      update([...stopped, answer(t('작업을 중지했습니다.', 'Stopped the task.'))])
      return done()
    }
    if (m.type === 'agent.send') {
      update(
        [
          { kind: 'user', id: 'message-' + ++serial, revision: 1, text: m.text },
          answer(t('예시 대화에 메시지를 추가했습니다.', 'Added your message to the sample chat.')),
        ],
        chat.working,
      )
      return done()
    }
    return false
  }
}
