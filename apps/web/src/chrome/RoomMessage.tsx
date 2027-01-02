import { ThreadChanges } from '../ticket/ThreadChanges.js'
import { usePitter } from '../api/store.js'
import { channelStatus } from '../workflow/request-runs.js'
import { ChatVideo } from './ChatVideo.js'
import { ArchiveLink } from '../worktree/ArchiveReview.js'
import { RoomReference } from './RoomReference.js'
import { RoomText } from './RoomText.js'
import { canRunInChat, hasFinalReview, isPending, messagePlace, messageSession } from '@pitter/protocol'
import { LinkedTickets, MessageMenu } from '../ticket/message-tickets.js'
import { messageAnchor } from '../ticket/room-tickets.js'
import type { ChannelMessage, ChannelRef, ChannelRun } from '@pitter/protocol'
import { useI18n, serverText } from '../i18n/index.js'
import { Avatar } from './AgentsPanel.js'
import { workspaceKey } from './panel-routing.js'
import { TerminalIcon } from '../theme/icons.js'
import type { RoomViewModel, Props, Space } from './use-room-view.js'

/** Current state of a bot and the workers it started. */
function runState(t: ReturnType<typeof useI18n>['t'], r: ChannelRun) {
  return r.phase && isPending(r)
    ? t(r.state === 'waiting' ? 'room.workerAsks' : `room.phase.${r.phase}`)
    : t(`room.${r.state}`)
}
function Workers({ run, spaces, open }: { run: ChannelRun; spaces: Space[]; open: Props['openSession'] }) {
  const { t } = useI18n()
  return run.workers?.map((w) => {
    const { hostId, worktreeId, sessionId } = w
    const text = [t('room.worker'), w.title, t(w.asks ? 'room.workerAsks' : `room.task.${w.state}`)].join(' · ')
    // There is no chat to open while the worktree is being created.
    if (!worktreeId) return <span key={w.id}>{text}</span>
    return (
      <button
        key={w.id}
        className="room-link"
        title={labelFor(spaces, { hostId, worktreeId })}
        onClick={() => open({ hostId, worktreeId, sessionId })}
      >
        <TerminalIcon size={13} />
        {text}
      </button>
    )
  })
}
/** Undefined once the location is gone. Callers leave it out instead of saying there is none. */
export const labelFor = (spaces: Space[], ref: ChannelRef) =>
  spaces.find((x) => workspaceKey(x) === workspaceKey(ref))?.label
// Preview only a location shared by all file choices. The server resolves it again on approval.
function automaticLabel(model: RoomViewModel, msg: ChannelMessage, run: ChannelRun) {
  const { spaces, data, p, dm } = model
  if (dm) return run.ref && labelFor(spaces, run.ref)
  const visible = (ref?: ChannelRef | null) => ref && spaces.find((s) => workspaceKey(s) === workspaceKey(ref))
  const current = visible(run.ref)
  if (current) return current.label
  const thread = new Set(
    data.messages.filter((m) => m.roomId === msg.roomId && m.threadId === msg.threadId).map((m) => m.id),
  )
  const previous = data.runs.findLast(
    (r) => r !== run && r.memberId === run.memberId && thread.has(r.messageId) && r.ref,
  )
  const prior = visible(previous?.ref)
  if (prior) return prior.label
  const defaults = run.choices
    ?.filter((c) => c.work)
    .map((c) => {
      const flow = p.workflows.find((w) => w.id === c.id && w.updatedAt === c.updatedAt)
      if (!flow) return
      const teams = p.teams.filter((t) =>
        flow.scope === 'team' ? t.id === flow.ownerId : t.memberIds.includes(run.memberId) && t.defaultSpace,
      )
      return teams.length === 1 ? visible(teams[0]?.defaultSpace) : undefined
    })
  return defaults?.every((space) => space === defaults[0]) ? defaults[0]?.label : undefined
}

function choiceLocation(model: RoomViewModel, msg: ChannelMessage, x: ChannelRun) {
  const { spaces, targets, target } = model
  const workChoice = !x.recheck && x.choices?.some((w) => w.work)
  const hint = workChoice && automaticLabel(model, msg, x)
  const selectedTree = x.recheck
    ? spaces.find((o) => workspaceKey(o) === workspaceKey(x.ref ?? undefined))
    : target(x.id)
  const lost = workChoice && !!targets[x.id] && targets[x.id] !== 'new' && !selectedTree
  return { workChoice, hint, selectedTree, lost }
}

function FlowDetails({ model, msg, job }: { model: RoomViewModel; msg: ChannelMessage; job: ChannelRun }) {
  const status = usePitter(model.p.store, (s) => channelStatus(job, s.runs))
  return runDetails(model, msg, job, status)
}

function runLabel({ p, members, t }: RoomViewModel, x: ChannelRun, status: ReturnType<typeof channelStatus>) {
  return x.flow ? (
    <button
      className="room-link"
      disabled={!p.openProcess || !p.workflows.some((w) => w.id === x.flow?.id)}
      onClick={() => p.openProcess?.(x.flow!.id, x.flow!.runId)}
    >
      {x.flow.name} #{x.flow.number} · {status === 'canceled' ? t('wf.run.canceled') : t(`room.${status}`)}{' '}
      {status === x.state && serverText(x.flow.step)}
    </button>
  ) : x.routing ? (
    t('room.route')
  ) : x.choices ? (
    t('room.pickFlow')
  ) : (
    <>
      {members.find((m) => m.id === x.memberId)?.name} · {runState(t, x)}
    </>
  )
}

function runDetails(
  model: RoomViewModel,
  msg: ChannelMessage,
  x: ChannelRun,
  status: ReturnType<typeof channelStatus> = x.state,
) {
  const { p, spaces, t, bindings, targets, setTargets, chooseFlow } = model
  const s = bindings.find((b) => b.sessionId === x.sessionId)
  const { workChoice, hint, selectedTree, lost } = choiceLocation(model, msg, x)
  return (
    <div className="room-run" key={x.id} data-state={status}>
      {runLabel(model, x, status)} {status === x.state && serverText(x.reason)}
      {x.videoJobId && <ChatVideo store={p.store} id={x.videoJobId} />}
      {recheckButton(model, msg, x)}
      {x.choices && (
        <div className="room-choices">
          {x.recheck && <span>{selectedTree?.label ?? t('wf.reconnectTree')}</span>}
          {workChoice && (
            <details open={lost || undefined}>
              <summary style={{ cursor: 'pointer' }}>{t('room.changeLocation')}</summary>
              <label>
                {t('wf.location')}{' '}
                <select
                  value={targets[x.id] ?? ''}
                  onChange={(e) => setTargets({ ...targets, [x.id]: e.target.value })}
                >
                  <option value="">
                    {t('wf.automatic')}
                    {hint ? ' · ' + hint : ''}
                  </option>
                  {lost && (
                    <option value={targets[x.id]} disabled>
                      {t('wf.reconnectTree')}
                    </option>
                  )}
                  <option value="new">{t('wf.newTree')}</option>
                  <optgroup label={t('wf.otherTree')}>
                    {spaces.map((s) => (
                      <option key={workspaceKey(s)} value={workspaceKey(s)}>
                        {s.label}
                      </option>
                    ))}
                  </optgroup>
                </select>
              </label>
            </details>
          )}
          {x.choices.map((w) => (
            <button
              key={w.id}
              disabled={x.recheck ? !selectedTree || !reviewWorkflow(p, x, w.id, w.updatedAt) : w.work && lost}
              onClick={() =>
                void chooseFlow(
                  x.id,
                  w.id,
                  w.work ? selectedTree : undefined,
                  !!workChoice && w.work === true && targets[x.id] === 'new',
                )
              }
            >
              {x.recheck ? serverText(w.name) : w.name}
              {w.approval ? ' · ' + t('room.approval') : ''}
            </button>
          ))}
          <button onClick={() => void chooseFlow(x.id, null)}>
            {x.recheck ? t('wf.cancelChoice') : t('room.direct')}
          </button>
        </div>
      )}
      {s && (
        <button className="room-link" onClick={() => p.openSession(s)}>
          {t('room.details')}
        </button>
      )}
    </div>
  )
}

function reviewWorkflow(p: Props, run: ChannelRun, id: string, updatedAt?: number) {
  return p.workflows.some(
    (w) =>
      w.id === id &&
      (updatedAt === undefined || w.updatedAt === updatedAt) &&
      canRunInChat(w, run.memberId, p.teams) &&
      hasFinalReview(w),
  )
}

function recheckButton(model: RoomViewModel, msg: ChannelMessage, x: ChannelRun) {
  const { p, r, thread, t, input } = model
  if (
    !thread ||
    msg.id !== thread ||
    !x.flow ||
    !x.ref ||
    !['done', 'failed'].includes(x.state) ||
    !reviewWorkflow(p, x, x.flow.id)
  )
    return null
  return (
    <button
      className="room-link"
      onClick={() => {
        r.write('/recheck ' + r.draft.replace(/^\s*(?:\/(?:recheck|재검수)(?:\s+|$))+/, ''))
        input.current?.focus()
      }}
    >
      {t('wf.recheck')}
    </button>
  )
}

function sessionLabel({ t, spaces }: RoomViewModel, session: ChannelRef & { home?: boolean | undefined }) {
  const place = session.home ? t('room.home') : labelFor(spaces, session)
  return t('room.details') + (place ? ' · ' + place : '')
}

export function messageLine(model: RoomViewModel, msg: ChannelMessage, grouped: boolean) {
  const { p, r, members, spaces, data, t, participants, log, byRun, jobs } = model
  const author = participants.find((m) => m.id === msg.author)
  const run = msg.runId ? byRun.get(msg.runId) : undefined
  const session = messageSession(data, msg)
  const runs = jobs.get(msg.id) ?? []
  return (
    <article
      id={messageAnchor(msg)}
      key={msg.id}
      className="room-line"
      data-own={msg.author === null}
      data-grouped={grouped}
    >
      {author ? (
        <button className="room-face" onClick={() => r.edit({ person: author.id })} aria-label={author.name}>
          <Avatar m={author} size={36} font={16} />
        </button>
      ) : (
        <span className="ch-face">{(msg.name || t('channel.me'))[0]}</span>
      )}
      <div>
        <Byline model={model} msg={msg} grouped={grouped} />
        <div className="message-body">
          <RoomText message={msg} session={session} place={messagePlace(data, msg)} reader={p.reader} scroller={log} />
          <MessageMenu actions={p.ticketActions} msg={msg} data={data} />
        </div>
        <RoomReference message={msg} />
        {run?.state === 'done' && run.videoJobId && <ChatVideo store={p.store} id={run.videoJobId} />}
        {!!msg.unassigned?.length && (
          <small>
            {t('room.recorded', {
              names: msg.unassigned.map((id) => members.find((m) => m.id === id)?.name).join(', '),
            })}
          </small>
        )}
        {session && (
          <button className="room-link" onClick={() => p.openSession(session)}>
            <TerminalIcon size={13} />
            {sessionLabel(model, session)}
          </button>
        )}
        {run?.workers && data.messages.findLast((x) => x.runId === run.id) === msg && (
          <div className="room-run">
            <Workers run={run} spaces={spaces} open={p.openSession} />
          </div>
        )}
        {model.thread === msg.id && p.ticketActions && !p.ticketActions.index.has('#' + messageAnchor(msg)) && (
          <ThreadChanges data={data} root={msg} store={p.store} />
        )}
        {msg.id === msg.threadId && <ArchiveLink thread={msg} />}
        <LinkedTickets actions={p.ticketActions} msg={msg} />
        {runs.map((x) =>
          x.flow ? <FlowDetails key={x.id} model={model} msg={msg} job={x} /> : runDetails(model, msg, x),
        )}
      </div>
    </article>
  )
}

function Byline({ model, msg, grouped }: { model: RoomViewModel; msg: ChannelMessage; grouped: boolean }) {
  const { t, lang, members } = model
  if (grouped) return null
  const author = members.find((m) => m.id === msg.author)
  return (
    <div className="room-byline">
      <b>{msg.name || t('channel.me')}</b>
      {author?.role && <small className="room-role">{author.role}</small>}
      <time dateTime={new Date(msg.at).toISOString()} title={new Date(msg.at).toLocaleString(lang)}>
        {new Date(msg.at).toLocaleTimeString(lang, { hour: '2-digit', minute: '2-digit' })}
      </time>
    </div>
  )
}
