import { createHash } from 'node:crypto'
import { appAlertText, reminderDetail, type Alert, type AlertContext, type NotificationLevel } from '@pitter/protocol'

// Resolve links before URL masking consumes the closing punctuation. A session preview
// can end midway through an emphasis span or a link destination.
function plainSummary(line: string) {
  return line
    .replace(/^#{1,6}\s+|^>\s+/, '')
    .replace(/^\*\s+/, '• ')
    .replace(/\s[*-]\s+(?=\*\*|__|\[)/g, ' • ')
    .replace(/!?\[([^[\]]+)\]\((?:[^()\s]|\([^()\s]*\))*(?:\)|$)/g, '$1')
    .replace(/\*\*|~~/g, '')
    .replace(/(?<!\w)(_{1,2}|\*)(?=\S)([^*_]+?)\1(?!\w)/g, '$2')
    .trim()
}

/** Drop code before selecting lines. Never trim a credential to the display limit before masking it. */
export function maskPreview(raw = '', markdown = false) {
  if (raw.length > 32768) return ''
  const lines: string[] = []
  let fence = ''
  for (const value of raw.split(/\r\n?|\n|\u2028|\u2029/)) {
    const line = value.trim()
    const marker = line.match(/^(?:```|~~~)/)?.[0]
    if (marker) {
      if (!fence) fence = marker
      else if (fence === marker) fence = ''
      continue
    }
    if (fence || !line || /^(?:[+-]|@@|diff --git|index [a-f\d]+\.\.|\$ |rm\s|sudo\s)/i.test(line)) continue
    const text = markdown ? plainSummary(line) : line
    if (!text) continue
    const safe = text
      .replace(/[\p{Cc}\u202a-\u202e\u2066-\u2069]/gu, ' ')
      .replace(/`[^`]*(?:`|$)/g, '[redacted]')
      .replace(/(?:\b[a-z][\w+.-]*:\/\/|www\.)\S+|[?#&](?:[\w-]*token|key|auth|signature)=\S+/gi, '[redacted]')
      .replace(/(?:^|\s)["']?(?:[a-z]:[\\/]|\/(?:Users|home)\/).*/gi, (match) =>
        match.startsWith(' ') ? ' [redacted]' : '[redacted]',
      )
      .replace(/\bBearer\s+\S+/gi, '[redacted]')
      .replace(/\b[\w-]*(?:api[_-]?key|token|secret|password|passwd|authorization)["']?\s*[:=].*/gi, '[redacted]')
      .replace(
        /(?:(?<![a-z\d])sk-|gh[pousr]_|github_pat_|xox[baprs]-|eyJ|AKIA|ASIA)[\w.+/=-]+|[a-z\d]{32,}|\bsecret\b/gi,
        '[redacted]',
      )
      .replace(/\S+/g, (word) => (word.includes('@') ? '[redacted]' : word))
      .replace(/\+?\d(?:[ ().-]*\d){7,}/g, '[redacted]')
      .replace(/(?:[a-z]:[\\/]|\\\\|\/(?:Users|home)\/|(?<![\w.-])\/(?=\S))\S*/gi, '[redacted]')
    lines.push(safe)
    if (lines.length === 3) break
  }
  return lines.join('\n')
}

const first = (s?: string) => maskPreview(s).split('\n')[0] ?? ''

const count = (n: number) => Number.isSafeInteger(n) && n >= 0

/** Numbers and single masked lines. Anything unexpected is dropped. */
function cleanDetails({ step, pr, site, app, terminal, usage }: AlertContext): AlertContext {
  return {
    ...(step ? { step: first(step) } : {}),
    ...(site ? { site: first(site) } : {}),
    ...(app ? { app: first(app) } : {}),
    ...(terminal ? { terminal: first(terminal) } : {}),
    ...(pr && [pr.number, pr.failed, pr.total].every(count)
      ? {
          pr: {
            number: pr.number,
            failing: pr.failing.slice(0, 3).map(first).filter(Boolean),
            failed: pr.failed,
            total: pr.total,
          },
        }
      : {}),
    ...(usage && count(usage.percent)
      ? {
          usage: {
            host: first(usage.host),
            engine: first(usage.engine),
            window: usage.window,
            percent: usage.percent,
            ...(usage.resetsAt && count(usage.resetsAt) ? { resetsAt: usage.resetsAt } : {}),
          },
        }
      : {}),
  }
}

export function cleanAlert(a: Alert, level: NotificationLevel): Alert {
  const { context: c, bot, name: _name, detail: _detail, worktreeId: _tree, ...rest } = a
  if (a.kind === 'approval')
    return { kind: a.kind, tag: 'approval-' + a.approvalId, approvalId: a.approvalId ?? '', quick: !!a.quick }
  const detail = reminderDetail(a, level)
  if (a.kind === 'phone' && a.assistant)
    return {
      kind: a.kind,
      tag: a.tag,
      assistant: a.assistant,
      level,
      ...(detail ? { detail } : {}),
      ...(a.briefing && level !== 'minimal' ? { briefing: a.briefing } : {}),
    }
  const base = { ...rest, level, ...(bot ? { bot: first(bot) } : {}) }
  if (level === 'minimal' || !c) return base
  return {
    ...base,
    context: {
      project: first(c.project),
      branch: first(c.branch),
      title: first(c.title),
      agent: first(c.agent),
      summary: maskPreview(c.summary, true)
        .split('\n', level === 'summary' ? 1 : 3)
        .join('\n'),
      ...cleanDetails(c),
    },
  }
}

const hash = (key: unknown) => createHash('sha256').update(JSON.stringify(key)).digest('base64url')
export function pushKeys(a: Alert) {
  const session = a.session ?? a.chat
  const key =
    a.kind === 'approval'
      ? ['approval', a.approvalId]
      : a.space
        ? ['space', a.space]
        : a.run
          ? ['run', a.run]
          : session
            ? [a.worktreeId ? 'tree' : 'session', session.hostId, a.worktreeId || session.sessionId]
            : ['tag', a.tag]
  return { threadId: hash(key), collapseId: hash([a.kind, key]) }
}

/** Include the transport envelope, JSON escaping and UTF-8 expansion in the budget. Never truncate an ID. */
export function pushJson(
  a: Alert,
  lang: 'ko' | 'en',
  render: (text: { title: string; body: string }) => unknown,
  limit = 4096,
) {
  const safe = cleanAlert(a, a.level ?? 'summary')
  for (const candidate of [safe, { ...safe, level: 'minimal' as const }, { kind: a.kind, tag: '' }]) {
    const json = JSON.stringify(render(appAlertText(lang, candidate)))
    if (Buffer.byteLength(json) <= limit) return json
  }
  throw new Error('Notification exceeds the payload limit')
}
