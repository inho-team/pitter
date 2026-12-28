import { isPendingAsk, plainPreview } from '@pitter/protocol'
import type { AgentItem, AgentModel, PendingAsk, QueueAction, QueuedMessage } from '@pitter/protocol'

export type TalkRow = { key: string; item: AgentItem } | { key: string; run: AgentItem[] }

/** 실패나 취소처럼 사람이 알아야 할 턴의 끝. */
export const badTurn = (i: AgentItem) => /fail|cancel|interrupt|abort|error/i.test(i.label ?? '')

/** 이어진 도구와 생각을 한 줄로 묶는다. 보이지 않는 턴 경계는 묶음을 끊지 않는다. */
export function talkRows(items: AgentItem[]): TalkRow[] {
  const rows: TalkRow[] = []
  let run: AgentItem[] | undefined
  for (const item of items) {
    if (item.kind === 'status' && item.reason === 'usage_limit') continue
    if (item.kind === 'turn' && !badTurn(item)) continue
    if (item.kind === 'tool' || item.kind === 'reasoning') {
      if (run) run.push(item)
      else rows.push({ key: item.id, run: (run = [item]) })
    } else {
      run = undefined
      rows.push({ key: item.id, item })
    }
  }
  return rows
}

/** 첫 화면의 줄 안에서 답해도 되는 것. 내용이 잘리거나 고를 것이 많으면 시트에서 답한다. */
export function answersInline(item: AgentItem): boolean {
  const { approval, ask } = item
  if (approval) {
    const detail = approval.detail ?? ''
    return approval.options.length <= 3 && detail.length <= 240 && detail.split('\n').length <= 5
  }
  const only = ask?.questions.length === 1 ? ask.questions[0]! : undefined
  return !!only && !only.multi && !only.free && only.options.length <= 3 && only.options.every((o) => !o.preview)
}

export const askKey = (a: PendingAsk) => `${a.hostId}/${a.sessionId}/${a.item.id}`

/** 차례로 답할 때 보일 것. 나중으로 미룬 것은 뒤로 보내고, 모두 미뤘으면 처음부터 다시 돈다. */
export function nextAsk(asks: PendingAsk[], later: string[], first?: string): PendingAsk | undefined {
  const fresh = asks.filter((a) => !later.includes(askKey(a)))
  const pinned = first === undefined ? undefined : fresh.find((a) => askKey(a) === first)
  if (pinned ?? fresh[0]) return pinned ?? fresh[0]
  return [...asks].sort((a, b) => later.lastIndexOf(askKey(a)) - later.lastIndexOf(askKey(b)))[0]
}

/** 기다리는 말을 한 칸 옮기는 요청. 순번이 아니라 옆의 말을 기준으로 삼는다. 끝이면 없다. */
export function moveAction(messages: QueuedMessage[], id: string, by: -1 | 1): QueueAction | undefined {
  const at = messages.findIndex((m) => m.id === id)
  const anchor = at < 0 ? undefined : messages[at + by]
  if (!anchor) return undefined
  return { op: 'move', messageId: id, side: by < 0 ? 'before' : 'after', anchorId: anchor.id }
}

/** 지금 모델. 고른 것이 없으면 기기의 기본 모델이다. */
export const modelNow = (models: AgentModel[], id: string | undefined): AgentModel | undefined =>
  models.find((m) => m.id === id) ?? (id === undefined ? models.find((m) => m.isDefault) : undefined)

/** One-line title of a question or approval. */
export const askTitle = (item: AgentItem): string => item.approval?.title ?? item.ask?.questions[0]?.text ?? ''

function isCard(item: AgentItem | undefined) {
  return item?.ask || item?.approval || item?.kind === 'handoff' || item?.kind === 'turn'
}
function newTurn(a: AgentItem | undefined, b: AgentItem | undefined) {
  return b?.kind === 'user' || (a?.turnId && b?.turnId && a.turnId !== b.turnId)
}

/** Read in chronological order even though the list is inverted. */
export function talkGap(before: TalkRow | undefined, next: TalkRow) {
  if (!before) return 0
  const a = 'item' in before ? before.item : before.run.at(-1)
  const b = 'item' in next ? next.item : next.run[0]
  if (newTurn(a, b)) return 32
  if (a?.kind === 'user' || isCard(a) || isCard(b)) return 16
  if ('run' in before && 'run' in next) return 0
  return a?.kind === 'assistant' && b?.kind === 'assistant' ? 12 : 8
}

export const awayFromLatest = (offset: number) => offset > 120

export function elapsed(ms: number) {
  const total = Math.max(0, Math.floor(ms / 1000))
  const pad = (n: number) => String(n).padStart(2, '0')
  const minutes = Math.floor(total / 60)
  return (minutes >= 60 ? Math.floor(minutes / 60) + ':' + pad(minutes % 60) : minutes) + ':' + pad(total % 60)
}

/** A snapshot can start in the middle of the most recent turn. */
export function lastTurn(items: AgentItem[], duration?: number) {
  const start = items.findLastIndex((i) => i.kind === 'user' && !i.childTurn)
  const turn = items.slice(start < 0 ? 0 : start + 1)
  const steps = turn.filter((i) => i.kind === 'tool' || i.kind === 'reasoning')
  const files = new Set<string>()
  for (const i of turn) {
    if (i.kind === 'diff' && i.label) files.add(i.label)
    for (const edit of i.activity?.edits ?? []) files.add(edit.path)
  }
  const end = turn.findLast((i) => i.kind === 'turn' && !i.childTurn)
  const first = items[start]?.observedAt
  const last = end?.observedAt ?? turn.at(-1)?.observedAt
  const ms = duration ?? (last !== undefined && first !== undefined ? last - first : 0)
  return {
    steps,
    failed: !!end && badTurn(end),
    seconds: Math.max(0, Math.floor(ms / 1000)),
    tools: steps.filter((i) => i.tool).length,
    files: files.size,
    settled: !!end || duration !== undefined || turn.some((i) => i.kind === 'assistant'),
  }
}

export function turnSummary(turn: ReturnType<typeof lastTurn>, t: import('../i18n/text/translate').Translate) {
  return (
    [
      turn.seconds && t('talk.turnDone', { n: turn.seconds }),
      turn.tools && t('talk.turnTools', { n: turn.tools }),
      turn.files && t('talk.turnFiles', { n: turn.files }),
    ]
      .filter(Boolean)
      .join(' · ') || t(turn.failed ? 'talk.turnFailed' : 'talk.turnComplete')
  )
}

/** What the bot said and did in this turn before it asked. Undefined until the chat holds the question. */
export function beforeAsk(items: AgentItem[], id: string): { said: string; steps: AgentItem[] } | undefined {
  const at = items.findIndex((i) => i.id === id)
  if (at < 0) return undefined
  const before = items.slice(0, at)
  const turn = before.slice(before.findLastIndex((i) => i.kind === 'user' && !i.childTurn) + 1)
  return {
    said: plainPreview(turn.findLast((i) => i.kind === 'assistant' && !!i.text)?.text ?? '', 400),
    steps: turn.filter((i) => i.kind === 'tool'),
  }
}

/** Mirrors AgentRelay.checkHandoff. Only live prompts can block the transfer. */
export const handoffBlockedByAsk = (items: AgentItem[]) => items.some((item) => !item.historical && isPendingAsk(item))

/** The command itself, without the shell program that runs it. The one-line row has no room for both. */
export function toolInput(input: string): string {
  const shell =
    /^\s*(?:"[^"]*?\b(?:powershell|pwsh|cmd|bash|zsh|sh)(?:\.exe)?"|(?:[^\s"]*[\\/])?(?:powershell|pwsh|cmd|bash|zsh|sh)(?:\.exe)?)\s+(?:(?:-\w+|\/[cdsq])\s+)+/i
  return input.replace(shell, '') || input
}
