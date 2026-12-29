import { createOptions, prepareTurn, type SessionPicks } from './agent-turn.js'
import { randomUUID } from 'node:crypto'
import { isRetiredAgent, type AgentAnswer, type AgentModel, type QueueAction } from '@pitter/protocol'
import { fileReference, isInlineImage } from '@pitter/core-runtime/agent-files'
import { parseQueue } from './agent-queue.js'
import { badShape } from './agent-items.js'
import {
  AnswerUnsupported,
  AutoPermissionUnavailable,
  ClearBlocked,
  OrcaRpcError,
  QuestionGone,
  QueuedChanged,
  QueuedGone,
  transportError,
} from './errors.js'
import { UnexpectedOrcaResponse } from './expect-shape.js'
import { orca } from './orca-runtime.js'
import { callOrcaRaw, type OrcaConnection } from './rpc.js'

import { AGENT_CLIENT_CAPABILITIES, opts, type Obj, isObj, unwrap, call, fenceOf } from './agent-rpc.js'
export { AGENT_CLIENT_CAPABILITIES } from './agent-rpc.js'
export * from './agent-stream.js'
// Calls and subscriptions for orca structured agent sessions (native chat). For a summary of the clone survey, see the orca API summary in the B1b plan.

/** orca accepts a fence only as a positive number or null (no check). Pitter's 0 means "not known yet". */
const expectedFence = (fence: number) => (fence > 0 ? fence : null)

/** Write request: sent with an envelope (operation id, fence, fingerprint). The fingerprint method can differ from the method name (approvals). */
async function mutate(
  conn: OrcaConnection,
  method: string,
  sessionId: string,
  fence: number,
  fields: Obj,
  fingerprintMethod = method,
  timeoutMs?: number,
): Promise<{ fence: number; value: unknown }> {
  const envelope = {
    sessionId,
    clientOperationId: orca.createStructuredAgentSessionOperationId(() => randomUUID()),
    expectedRuntimeFence: expectedFence(fence),
    payloadFingerprint: orca.structuredAgentSessionPayloadFingerprint({ method: fingerprintMethod, sessionId, fields }),
  }
  const r = await call(conn, method, { envelope, ...fields }, timeoutMs)
  return { fence: fenceOf(r, fence), value: r.value }
}

/** images are the paths of images uploaded to that device. */
const userBody = (text: string, images: string[] = []) => ({
  kind: 'message',
  role: 'user',
  blocks: [
    ...(text || !images.length ? [{ type: 'text', text }] : []),
    ...images.map((path) => ({ type: 'image-ref', path })),
  ],
})

/** List of structured agent ids that the device's orca has. */
export async function listAgents(conn: OrcaConnection): Promise<string[]> {
  const r = await call(conn, 'agentSession.agents', {})
  if (!Array.isArray(r.agents)) throw badShape('agentSession.agents', r, 'agents is not an array')
  const ids = r.agents.map((a) => {
    if (!isObj(a) || typeof a.agent !== 'string')
      throw badShape('agentSession.agents', r, 'An agent id is not a string')
    return a.agent
  })
  return [...new Set(ids.filter((id) => !isRetiredAgent(id)))]
}

/** Creates a new session and sends the first message with it. */
export async function createAgentSession(
  conn: OrcaConnection,
  args: { worktreeId: string; agent: string; text: string } & SessionPicks,
  turn = prepareTurn(),
): Promise<{ sessionId: string; fence: number }> {
  const { sessionId, messageId } = turn
  const params = orca.structuredAgentSessionCreateParams({
    sessionId,
    worktree: `id:${args.worktreeId}`,
    agent: args.agent,
    firstMessage: { clientMessageId: messageId, body: userBody(args.text) },
    ...createOptions(args),
    randomUuid: () => randomUUID(),
  })
  const r = await call(conn, 'agentSession.create', params)
  const value = isObj(r.value) ? r.value : r
  return {
    sessionId: typeof value.sessionId === 'string' ? value.sessionId : sessionId,
    fence: fenceOf(value, fenceOf(r, 0)),
  }
}

/** Creates a chat with a given ID and no first message. SendOutcomeUnknown if the response is lost. */
export async function createEmptyAgentSession(
  conn: OrcaConnection,
  a: { sessionId: string; worktreeId: string; agent: string } & SessionPicks,
): Promise<void> {
  const method = 'agentSession.create'
  const params = orca.structuredAgentSessionCreateParams({
    sessionId: a.sessionId,
    worktree: `id:${a.worktreeId}`,
    agent: a.agent,
    ...createOptions(a),
    randomUuid: () => randomUUID(),
  })
  const response = await callOrcaRaw(conn, method, params, opts).catch((e: unknown) => {
    throw transportError(method, e)
  })
  unwrap(method, response)
}

export async function sendAgentMessage(
  conn: OrcaConnection,
  sessionId: string,
  fence: number,
  text: string,
  images: string[] = [],
  /** With queue, the device holds the message while the agent is working and sends it later. The device needs `agent-session.queued-messages.v2`. */
  how: { queue?: boolean; recovery?: { itemId: string; check(): Promise<void> } } = {},
  turn = prepareTurn(sessionId),
): Promise<{ fence: number }> {
  // Run after checkpoint capture. The host checks the cut again atomically at admission.
  if (how.recovery) await how.recovery.check()
  const params = orca.structuredAgentSessionMessageSendMutation({
    ...(how.recovery ? { usageLimitContinuationOfTurnItemId: how.recovery.itemId } : {}),
    sessionId,
    clientOperationId: turn.messageId,
    expectedRuntimeFence: expectedFence(fence),
    body: userBody(text, images),
    ...(how.queue ? { delivery: 'queue-if-active' as const } : {}),
  })
  const r = await call(conn, 'agentSession.send', params)
  return { fence: fenceOf(r, fence) }
}

/** Same as the time orca waits for the answer to a conversation command (AGENT_SESSION_CONVERSATION_COMMAND_TIMEOUT_MS). */
const CLEAR_TIMEOUT_MS = 195_000
/** Refusals that can be retried once the current work ends. */
const CLEAR_LATER = [
  'turnActive',
  'messagesUnsettled',
  'promptPending',
  'backgroundTasksRunning',
  'handoffInFlight',
  'conversationCommandInFlight',
]

/** Clears the conversation. The session stays. Sending `/clear` as text does not clear it, and on some devices the chat stays in the working state. */
export async function clearAgentSession(
  conn: OrcaConnection,
  sessionId: string,
  fence: number,
): Promise<{ fence: number }> {
  const method = 'agentSession.conversationCommand'
  const r = await mutate(conn, method, sessionId, fence, { command: 'clear' }, method, CLEAR_TIMEOUT_MS).catch(
    (e: unknown) => {
      const reason = e instanceof OrcaRpcError && isObj(e.data) ? e.data.reason : undefined
      throw typeof reason === 'string' && CLEAR_LATER.includes(reason) ? new ClearBlocked() : e
    },
  )
  // Older orca versions create a new session. Pitter only supports orca versions that keep the session.
  if (!isObj(r.value) || r.value.state !== 'completed' || r.value.replacementSessionId !== undefined)
    throw badShape(
      method,
      r.value,
      `The answer does not say that the conversation was cleared: ${JSON.stringify(r.value)?.slice(0, 300)}`,
    )
  return { fence: r.fence }
}

/** Size of one upload chunk. Same as orca's file upload. A multiple of 3 so that it fits base64 groups of four characters. */
const UPLOAD_CHUNK = 384 * 1024

/** Uploads an image to attach to a chat and gives its path on that device. Call only when the device knows `agent-session.attachments.v1`. */
export async function uploadAgentImage(
  conn: OrcaConnection,
  a: { sessionId: string; name: string; base64: string },
): Promise<string> {
  return upload(conn, a.sessionId, a.name, Buffer.from(a.base64, 'base64'))
}

/**
 * Uploads files to that device and gives the text and image paths to send along. Images the agent can view directly are attached as images;
 * the rest are added as file references at the end of the text. Call only when the device knows `agent-session.attachments.v1`.
 */
export async function attachAgentFiles(
  conn: OrcaConnection,
  a: { sessionId: string; text: string; files: { name: string; bytes: Buffer }[] },
): Promise<{ text: string; images: string[] }> {
  const images: string[] = []
  const references: string[] = []
  for (const f of a.files) {
    const path = await upload(conn, a.sessionId, f.name, f.bytes)
    if (isInlineImage(f.name)) images.push(path)
    else references.push(fileReference(path))
  }
  return { text: [a.text, references.join('\n')].filter(Boolean).join('\n\n'), images }
}

async function upload(conn: OrcaConnection, sessionId: string, name: string, bytes: Buffer): Promise<string> {
  const text = async (what: string, params: Obj, field: string) => {
    const method = `agentSessionAttachment.${what}`
    const r = await call(conn, method, params)
    const value = r[field]
    if (typeof value !== 'string') throw badShape(method, r, `${field} is not a string`)
    return value
  }
  const start = { sessionId, name, byteLength: bytes.length }
  const uploadId = await text('uploadStart', start, 'uploadId')
  try {
    // An empty file also sends one empty chunk.
    for (let offset = 0; offset === 0 || offset < bytes.length; offset += UPLOAD_CHUNK)
      await call(conn, 'agentSessionAttachment.uploadAppend', {
        uploadId,
        offset,
        contentBase64: bytes.subarray(offset, offset + UPLOAD_CHUNK).toString('base64'),
      })
    return await text('uploadCommit', { uploadId }, 'path')
  } catch (e) {
    await call(conn, 'agentSessionAttachment.uploadAbort', { uploadId }).catch(() => {})
    throw e
  }
}

/** Stop. If the host knows conversation stop (conversation-stop.v1), it is sent without a target turn. */
export async function stopAgent(
  conn: OrcaConnection,
  sessionId: string,
  fence: number,
  how: { turnId?: string; conversationStop: boolean },
): Promise<void> {
  const fields: Obj = !how.conversationStop && how.turnId ? { turnId: how.turnId } : {}
  await mutate(conn, 'agentSession.cancel', sessionId, fence, fields)
}

/** Answers an approval card. The fingerprint method is 'agentSession.respondTo:approval', not the method name. */
export async function respondApproval(
  conn: OrcaConnection,
  sessionId: string,
  fence: number,
  a: { itemId: string; revision: number; optionId: string },
): Promise<void> {
  const method = 'agentSession.respondToApproval'
  const fields = { itemId: a.itemId, expectedRevision: a.revision, optionId: a.optionId }
  await mutate(conn, method, sessionId, fence, fields, 'agentSession.respondTo:approval').catch(replyFailure(method))
}

const QUESTION_GONE = ['agent_session_item_revision_stale', 'agent_session_already_resolved']
const replyFailure =
  (method: string) =>
  (e: unknown): never => {
    if (e instanceof OrcaRpcError) throw QUESTION_GONE.includes(e.code) ? new QuestionGone() : e
    throw e instanceof UnexpectedOrcaResponse ? e : transportError(method, e)
  }

/**
 * Answers a question. structured tells whether the device has `agent-session.question-answers.v1`.
 * The device accepts only the first answer. A different answer to a finished question gives QuestionGone; the same answer as the accepted one succeeds.
 * So even if the connection drops after sending and SendOutcomeUnknown is thrown, the user can send the same answer again.
 */
export async function respondQuestion(
  conn: OrcaConnection,
  sessionId: string,
  fence: number,
  a: { itemId: string; revision: number; answers: AgentAnswer[] },
  how: { structured: boolean },
): Promise<void> {
  const [first] = a.answers
  const single = a.answers.length === 1 && first!.optionIds.length === 1 && first!.other === undefined
  if (!how.structured && !single) throw new AnswerUnsupported()
  const method = 'agentSession.respondToQuestion'
  const answer = how.structured ? { answers: a.answers } : { optionId: first!.optionIds[0] }
  const fields = { itemId: a.itemId, expectedRevision: a.revision, ...answer }
  await mutate(conn, method, sessionId, fence, fields, 'agentSession.respondTo:question').catch(replyFailure(method))
}

/** Sends a queued message now, removes, edits or moves it, or resumes a stopped queue. For edit, text includes the attachment references. */
export async function changeQueue(
  conn: OrcaConnection,
  sessionId: string,
  fence: number,
  a: QueueAction,
): Promise<void> {
  const act = async (name: string, fields: Obj): Promise<Obj> => {
    const method = `agentSession.${name}`
    const { value } = await mutate(conn, method, sessionId, fence, fields).catch((e: unknown) => {
      throw e instanceof OrcaRpcError || e instanceof UnexpectedOrcaResponse ? e : transportError(method, e)
    })
    if (!isObj(value)) throw badShape(method, value, 'The result is not an object')
    return value
  }
  if (a.op === 'resume') return void (await act('queuedMessagesResume', {}))
  const { messageId } = a
  if (a.op === 'send') return void (await act('queuedMessageSend', { messageId }))
  if (a.op === 'remove') {
    const r = await act('queuedMessageDelete', { messageId })
    if (r.deleted !== true && r.disposition !== 'withdrawn') throw new QueuedGone()
    return
  }
  if (a.op === 'move') {
    const anchor = a.side === 'before' ? { beforeMessageId: a.anchorId } : { afterMessageId: a.anchorId }
    const r = await act('queuedMessageMove', { messageId, ...anchor })
    if (r.status === 'moved' || r.status === 'unchanged') return
    if (r.status === 'stale') throw new QueuedChanged()
    if (r.status === 'gone') throw new QueuedGone()
    throw badShape('agentSession.queuedMessageMove', r, `Could not move the message: ${JSON.stringify(r.status)}`)
  }
  const r = await act('queuedMessageUpdate', { messageId, expectedBodyFingerprint: a.version, text: a.text })
  if (r.status === 'updated' || r.status === 'unchanged') return
  if (r.status === 'changed') throw new QueuedChanged()
  if (r.status === 'gone') throw new QueuedGone()
  throw badShape('agentSession.queuedMessageUpdate', r, `Could not edit the message: ${JSON.stringify(r.status)}`)
}

export async function rememberCodexPicks(conn: OrcaConnection, sessionId: string, modelId: string, effort?: string) {
  const picks = [{ modelId, optionId: 'model', value: modelId }]
  if (effort) picks.push({ modelId, optionId: 'effort', value: effort })
  const method = 'settings.mutateNativeChatSessionOptions'
  const result = await call(conn, method, { type: 'apply-picks', agent: 'codex', sessionId, picks }, 8000)
  if (result.ok !== true) throw badShape(method, result, 'Could not confirm the settings change.')
}

export async function setAgentOption(
  conn: OrcaConnection,
  sessionId: string,
  fence: number,
  key: 'model' | 'effort' | 'permissionMode',
  value: string,
): Promise<void> {
  await mutate(conn, 'agentSession.setOption', sessionId, fence, { key, value }).catch((e: unknown) => {
    const reason = e instanceof OrcaRpcError && isObj(e.data) ? e.data.reason : undefined
    throw reason === 'autoPermissionUnavailable' ? new AutoPermissionUnavailable() : e
  })
}

function parseModels(method: string, raw: unknown): AgentModel[] {
  if (!Array.isArray(raw)) throw badShape(method, raw, 'models is not an array')
  return raw.filter(isObj).map((m) => ({
    id: String(m.id),
    label: typeof m.label === 'string' ? m.label : String(m.id),
    isDefault: m.isDefault === true,
    ...(typeof m.defaultEffort === 'string' ? { defaultEffort: m.defaultEffort } : {}),
    efforts: (Array.isArray(m.efforts) ? m.efforts.filter(isObj) : []).map((e) => ({
      value: String(e.value),
      label: typeof e.label === 'string' ? e.label : String(e.value),
    })),
  }))
}

export type AgentOptions = {
  models: AgentModel[]
  current: { model?: string; effort?: string; permissionMode?: string }
}

/** Model choices of an open session and the current value. */
export async function agentOptions(conn: OrcaConnection, sessionId: string): Promise<AgentOptions> {
  const r = await call(conn, 'agentSession.options', { sessionId })
  const cur = isObj(r.current) ? r.current : {}
  return {
    models: parseModels('agentSession.options', r.models),
    current: {
      ...(typeof cur.model === 'string' ? { model: cur.model } : {}),
      ...(typeof cur.effort === 'string' ? { effort: cur.effort } : {}),
      ...(typeof cur.permissionMode === 'string' ? { permissionMode: cur.permissionMode } : {}),
    },
  }
}

/** Model list used before a new session. Empty if orca does not know it yet. */
export async function agentModelCatalog(
  conn: OrcaConnection,
  agent: string,
  worktreeId: string,
): Promise<AgentModel[]> {
  if (isRetiredAgent(agent)) return []
  const method = 'agentSession.modelCatalog'
  const params = { agent, worktree: `id:${worktreeId}` }
  const first = await call(conn, method, params)
  // Only hosts that said they are building the list support the wait option. If it fails while waiting, the list already received is kept.
  if (first.listingInProgress === true) {
    const latest = await call(conn, method, { ...params, waitForListing: true }).catch(() => undefined)
    if (latest && latest.origin !== 'unknown' && latest.models !== undefined) return parseModels(method, latest.models)
  }
  if (first.origin === 'unknown' || first.models === undefined) return []
  return parseModels(method, first.models)
}

/** Closes only the provider and its memory (the record stays in orca). */
export async function closeAgentSession(conn: OrcaConnection, sessionId: string): Promise<void> {
  await call(conn, 'agentSession.close', { sessionId })
}

/** What is pending in a chat. A value the device did not report is null (which does not mean none). */
export type AgentLoad = {
  failedItemId?: string
  fence?: number
  /** Whether a turn is running. A turn waiting for an answer is also running. */
  working: boolean | null
  /** Number of approvals and questions waiting for an answer. */
  asks: number | null
  /** Number of queued messages. */
  queued: number | null
  /** Number of running background tasks. */
  background: number | null
}

// Without declaring this name, orca leaves out background tasks that cannot be stopped.
const LOAD_CAPABILITIES = [
  ...AGENT_CLIENT_CAPABILITIES,
  'agent-session.background-task-stop.v1',
  'agent-session.background-task-row-stop.v1',
]

/** Reads once what is pending in a chat, without subscribing. */
export async function agentLoad(conn: OrcaConnection, sessionId: string): Promise<AgentLoad> {
  const method = 'agentSession.history'
  const params = { sessionId, direction: 'tail', limit: 1 }
  const response = await callOrcaRaw(conn, method, params, { ...opts, capabilities: LOAD_CAPABILITIES })
  // The page arrives even when ok is false (reset). That is not a refusal, so unwrap is not used.
  if (!response.ok) throw new OrcaRpcError(method, response.error.code, response.error.message, response.error.data)
  const page = isObj(response.result) ? response.result.page : undefined
  if (!isObj(page)) throw badShape(method, response.result, 'There is no page')
  const latest = page.latestTurn
  const failed =
    page.sessionId === sessionId &&
    isObj(latest) &&
    typeof latest.itemId === 'string' &&
    isObj(latest.turn) &&
    latest.turn.outcome === 'failure'
  return {
    ...(failed ? { failedItemId: latest.itemId as string, fence: fenceOf(page, 0) } : {}),
    working: typeof page.working === 'boolean' ? page.working : null,
    asks: Array.isArray(page.actionablePromptIds) ? page.actionablePromptIds.length : null,
    queued: parseQueue(method, sessionId, page)?.cards.length ?? null,
    background: backgroundCount(method, page.backgroundTasks),
  }
}

function backgroundCount(method: string, state: unknown): number | null {
  if (state === undefined) return null
  if (state === null) return 0
  if (!isObj(state)) throw badShape(method, state, 'backgroundTasks is not an object')
  // If there is no list, or it is empty but reported as incomplete, the count is unknown.
  if (!Array.isArray(state.tasks) || (state.incomplete === true && !state.tasks.length)) return null
  return state.tasks.length
}

/** Starts the session before subscribing to an existing one on older hosts (without subscribe-installs-host.v1). */
export async function holdAgentSession(conn: OrcaConnection, sessionId: string, holderId: string): Promise<void> {
  await call(conn, 'agentSession.hold', { sessionId, holderId })
}

/** Provider session used to continue in the CLI (session id of claude or codex). */
export async function agentProviderSession(
  conn: OrcaConnection,
  sessionId: string,
): Promise<{ key: string; id: string; cwd?: string } | undefined> {
  const response = await callOrcaRaw(conn, 'agentSession.history', { sessionId, direction: 'tail', limit: 1 }, opts)
  if (!response.ok)
    throw new OrcaRpcError('agentSession.history', response.error.code, response.error.message, response.error.data)
  const r = response.result
  const p = isObj(r) && isObj(r.providerSession) ? r.providerSession : undefined
  if (!p || typeof p.id !== 'string') return undefined
  return { key: String(p.key), id: p.id, ...(typeof p.cwd === 'string' ? { cwd: p.cwd } : {}) }
}
