import type { Context } from 'hono'
import { matchedRoutes } from 'hono/route'

// Match Hono's registered routes, not a second interpretation of the URL or its encoded IDs.
const writes = new Set(
  [
    'workflows/ensure',
    'workflows/:id',
    'workflows/:id/on',
    'channels/draft',
    'templates/refine',
    'knowledge/ask',
    'tickets',
    'teams',
    'teams/:id',
    'members',
    'members/:id',
    'assistant',
    'tickets/:id/start',
    'tickets/:id/comments',
    'hosts/:id/agent-message',
    'hosts/:id/review',
    'hosts/:id/review/rerun',
    'hosts/:id/git/commit-draft',
    'hosts/:id/git/resolve',
    'hosts/:id/git/discard',
    'hosts/:id/devices/:deviceId/open',
    'hosts/:id/devices/:deviceId/shutdown',
    'computer/resume',
    'computer/uses/:id/permit',
    'browser/pages/:id/navigate',
    'browser/pages/:id/back',
    'browser/pages/:id/reload',
    'browser/spaces/:id/take',
    'browser/send',
    'connections/:id/open',
    'connections/answer',
    'transfers',
    'scenes/:name',
    'video/jobs',
    'video/jobs/:id/place',
    'video/jobs/:id/link',
    ...['write', 'create', 'createDir', 'delete', 'rename', 'format'].map((name) => 'hosts/:id/files/' + name),
    ...['text', 'content', 'folder', 'rename', 'mode', 'remove'].map((name) => 'connections/:id/files/' + name),
  ].map((path) => '/api/v1/' + path),
)

export async function phoneAction(c: Context) {
  if (c.req.method === 'GET' || c.req.method === 'HEAD') return false
  const path = matchedRoutes(c).find((route) => route.method === c.req.method)?.path
  if (!path) return false
  if (path === '/api/v1/tickets/:id' && c.req.method === 'PATCH') {
    const patch = await c.req.json<Record<string, unknown>>().catch(() => null)
    // Both assignment and removal can deliver a message to the previous owner.
    return !!patch && (Object.hasOwn(patch, 'assigneeId') || Object.hasOwn(patch, 'status'))
  }
  return needsGrant(path, c)
}

async function needsGrant(path: string, c: Context) {
  const input = () => c.req.json<Record<string, unknown>>().catch(() => null)
  switch (path) {
    case '/api/v1/schedule':
      return automaticRun(await input())
    case '/api/v1/hosts/:id/git/checkpoints':
      return ['create', 'restore'].includes(String((await input())?.action))
    case '/api/v1/hosts/:id/git/action':
      return ((await input())?.action as { op?: string } | undefined)?.op !== 'abort'
    case '/api/v1/transfers/:id':
      return c.req.method === 'POST' && (await input())?.action !== 'pause'
    case '/api/v1/browser/spaces/:id/answer':
    case '/api/v1/computer/asks/:id/answer':
      return (await input())?.allow === true
    case '/api/v1/browser/pages/:id/act':
      return browserControl(await input())
    case '/api/v1/video/unity':
      return ['enter', 'PlayMode', 'EditMode'].includes(String((await input())?.action))
    case '/api/v1/video/studio':
      return studioWrite(await input())
    default:
      return writes.has(path)
  }
}

function automaticRun(request: Record<string, unknown> | null) {
  const item = request?.item as { workflowId?: string; memberId?: string } | undefined
  return !!(item?.workflowId || item?.memberId)
}

function browserControl(action: Record<string, unknown> | null) {
  switch (action?.do) {
    case 'stop':
    case 'find':
    case 'findEnd':
    case 'zoom':
      return false
    case 'answer':
      return action.ok !== false
    case 'popup':
      return action.open !== false
    case 'passkey':
      return action.to !== 'cancel'
    default:
      return true
  }
}

function studioWrite(request: Record<string, unknown> | null) {
  if (request?.action === 'review') return request.accept === true
  return ['edit', 'move', 'undo', 'propose'].includes(String(request?.action))
}
