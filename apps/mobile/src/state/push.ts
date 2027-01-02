type AssistantSession = { hostId: string; sessionId: string }

function assistantPath(d: Record<string, unknown>, main?: AssistantSession) {
  if (
    d.kind === 'phone' &&
    typeof d.assistant === 'string' &&
    ['digest', 'upcoming', 'staleAsk', 'stalledWork', 'idleTicket'].includes(d.assistant)
  )
    return main
      ? '/session/' + encodeURIComponent(main.hostId) + '/' + encodeURIComponent(main.sessionId)
      : '/new?assistant=1'
}

type Answer = { hostId: string; sessionId: string; item: { id: string } }
let answering: Answer | undefined
export function watchAnswer(ask: Answer | undefined) {
  answering = ask
  return () => {
    if (answering === ask) answering = undefined
  }
}

/** Notifications already read on another device. One that arrives after its dismissal is not shown. */
const dismissed = new Set<string>()
export function rememberDismissed(id: string) {
  dismissed.add(id)
  if (dismissed.size > 256) dismissed.delete(dismissed.values().next().value!)
}

type Dismissal = { notificationId: string; shownTag?: string; sentAt?: number }
const record = (v: unknown) => (typeof v === 'object' && v !== null ? (v as Record<string, unknown>) : undefined)

/** The dismissal in a push, or undefined for any other push. iOS nests the server's fields under body. */
export function dismissalOf(push: unknown): Dismissal | undefined {
  const message = record(push)
  const data = record(message?.data)
  const d = record(data?.body) ?? data
  if (d?.kind !== 'dismiss' || typeof d.notificationId !== 'string' || !d.notificationId) return
  return {
    notificationId: d.notificationId,
    ...(typeof d.shownTag === 'string' ? { shownTag: d.shownTag } : {}),
    ...(typeof message?.sentTime === 'number' ? { sentAt: message.sentTime } : {}),
  }
}

/** Whether this is the notification being dismissed. */
export function holds(
  shown: { date: number; request: { identifier: string; content: { data?: Record<string, unknown> | null } } },
  { notificationId, shownTag, sentAt }: Dismissal,
) {
  const { identifier, content } = shown.request
  if (content.data?.notificationId === notificationId) return true
  // Android drew this one while the app was in the background, so only its tag is known.
  // One that appeared after the dismissal was sent is newer and stays.
  return (
    shownTag !== undefined &&
    sentAt !== undefined &&
    identifier === `expo-notifications://foreign_notifications?tag=${encodeURIComponent(shownTag)}&id=0` &&
    shown.date <= sentAt
  )
}

export function showPush(data: Record<string, unknown>, path: string) {
  if (data.kind === 'test') return true
  if (data.kind === 'dismiss' || dismissed.has(String(data.notificationId))) return false
  if (path === '/answer' && answering && data.kind === 'needsYou')
    return (
      data.hostId !== answering.hostId ||
      data.sessionId !== answering.sessionId ||
      (typeof data.askId === 'string' && data.askId !== answering.item.id)
    )
  const screen = (value: string) => value.split('?')[0]?.replace(/^\/reply\//, '/session/')
  return screen(placeOfPush(data)) !== screen(path)
}

const isUuid = (id: unknown): id is string => typeof id === 'string' && /^[0-9a-f-]{36}$/.test(id)
function approvalPath(id: unknown) {
  return isUuid(id) ? '/approval/' + id : '/activity'
}

function terminalPath(host?: string, terminal?: string) {
  return host && terminal && ![host, terminal].some((x) => x === '.' || x === '..')
    ? `/terminal/${host}/${terminal}`
    : '/activity'
}

function checksPath({ kind, checksTarget: target, prNumber: pr }: Record<string, unknown>) {
  if ((kind !== 'prChecks' && kind !== 'prPassed') || typeof target !== 'string' || !/^[0-9a-f]{64}$/.test(target))
    return
  return `/checks/${target}` + (typeof pr === 'string' && /^[1-9]\d{0,9}$/.test(pr) ? '?pr=' + pr : '')
}

/** The screen to open when a notification is tapped. Pairs with the server's alertData. For an unknown shape, opens the activity tab. */
export function placeOfPush(data: unknown, main?: AssistantSession): string {
  const d = (typeof data === 'object' && data !== null ? data : {}) as Record<string, unknown>
  const id = (key: string) => {
    const v = d[key]
    return typeof v === 'string' && v !== '' ? encodeURIComponent(v) : undefined
  }
  const checks = checksPath(d)
  if (checks) return checks
  if (d.kind === 'alert80') return '/usage'
  if (d.kind === 'bell') return terminalPath(id('terminalHostId'), id('terminalId'))
  if (d.kind === 'approval') return approvalPath(d.approvalId)
  const assistant = assistantPath(d, main)
  if (assistant) return assistant
  const [host, session, space, run] = [id('hostId'), id('sessionId'), id('space'), id('run')]
  if (space) return `/browser/${space}`
  if (d.kind === 'needsYou' && isUuid(d.computerAskId)) return `/control/${d.computerAskId}`
  if (run) return `/run/${run}`
  if (host && session) {
    const ask = id('askId'),
      turn = id('turnId')
    if (d.kind === 'needsYou' && ask) return `/reply/${host}/${session}?askId=${ask}`
    return `/session/${host}/${session}` + (d.kind === 'workDone' && turn ? '?turnId=' + turn : '')
  }
  return d.kind === 'test' ? '/settings' : '/activity'
}
