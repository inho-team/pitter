import { messageLine, labelFor } from './RoomMessage.js'
import { type Props, type RoomViewProps, useRoomView, type RoomViewModel } from './use-room-view.js'
import { DagStarter } from './RoomWorkflows.js'
import { EmptyState } from './EmptyState.js'
import { Configure } from './ChannelSetup.js'
import { memberLabel, defaultRecipient, mentions } from '@pitter/protocol'
import type { ChannelMessage } from '@pitter/protocol'
import { Avatar } from './AgentsPanel.js'
import { workspaceKey } from './panel-routing.js'
import { ArrowUpIcon, BackIcon, GearIcon } from '../theme/icons.js'
import './rooms.css'

export function RoomView(props: RoomViewProps) {
  const model = useRoomView(props)
  const { p, r, room, t, dm } = model
  if (!room && !dm)
    return (
      <>
        <div className="ch-head">
          {p.start}
          <span style={{ flex: 1 }} />
          {p.end}
        </div>
        <EmptyState layout="panel" className="room-welcome">
          {p.firstUse && !r.error ? (
            <div className="room-start">
              <h2>{t('room.start')}</h2>
              <button onClick={() => r.edit({})}>{t('room.new')}</button>
              <span>{t('room.startChannel')}</span>
              <button onClick={p.firstUse.ticket}>{t('ticket.new')}</button>
              <span>{t('room.startTicket')}</span>
              <button onClick={p.firstUse.connect}>{t('empty.connectThisMac')}</button>
              <span>{t('room.startMac')}</span>
              <button onClick={p.firstUse.phone}>{t('remote.title')}</button>
              <span>{t('room.startPhone')}</span>
            </div>
          ) : (
            <>
              {r.error ? t('room.offline') : t('room.welcome')}
              <button onClick={() => r.edit({})}>{t('room.new')}</button>
            </>
          )}
        </EmptyState>
      </>
    )
  const title = dm ? memberLabel(dm) : '# ' + room?.name
  return (
    <>
      {roomHeader(model, title)}
      {roomDetails(model)}
      {roomSessions(model)}
      {r.error && <div role="alert">{t('room.offline')}</div>}
      {roomLog(model, title)}
      {roomComposer(model, title)}
    </>
  )
}

function roomHeader(model: RoomViewModel, title: string) {
  const { p, r, room, thread, t, dm, participants, closeThread } = model
  return (
    <div className="ch-head">
      {p.start}
      {thread && (
        <button title={t('room.back')} onClick={closeThread}>
          <BackIcon size={18} />
        </button>
      )}
      <button className="ch-title" onClick={() => r.edit(dm ? { person: dm.id } : { room: room!.id })}>
        {title}
        {thread ? ' / ' + t('room.thread') : ''}
      </button>
      <div className="room-people">
        {participants.slice(0, 5).map((m) => (
          <button key={m.id} title={m.name} aria-label={m.name} onClick={() => r.edit({ person: m.id })}>
            <Avatar m={m} size={26} font={12} />
          </button>
        ))}
      </div>
      <button title={t('room.configure')} onClick={() => r.edit(dm ? { person: dm.id } : { room: room!.id })}>
        <GearIcon size={17} />
      </button>
      {p.end}
    </div>
  )
}

function roomDetails(model: RoomViewModel) {
  const { p, r, spaces, room, thread, t, dm, lead, showRuns, setShowRuns, invited, direct, workers, setChatOnly, at } =
    model
  return (
    <div className="room-meta">
      {lead && (
        <span>
          {t('room.lead')} · {lead.name}
        </span>
      )}
      {(room?.teamIds ? invited : p.teams.filter((team) => lead && team.memberIds.includes(lead.id))).map((team) => (
        <span key={team.id} style={{ display: 'inline-flex', gap: 16 }}>
          <button onClick={() => p.editTeam(team.id)}>
            <GearIcon size={14} /> {team.name} · {t('room.teamSettings')}
          </button>
          <button onClick={() => p.openTeamFlow(team.id)}>{t('wf.center')}</button>
        </span>
      ))}
      {dm && spaces.length ? (
        <details>
          <summary>
            {t('wf.location')} /{' '}
            {at
              ? (spaces.find((s) => workspaceKey(s) === workspaceKey(at))?.label ?? at.worktreeId)
              : t('wf.automatic')}
          </summary>
          <select
            aria-label={t('room.space')}
            disabled={!!thread}
            value={at ? workspaceKey(at) : ''}
            onChange={(e) => {
              setChatOnly(e.target.value)
            }}
          >
            <option value="">{t('wf.automatic')}</option>
            {at && !spaces.some((s) => workspaceKey(s) === workspaceKey(at)) && (
              <option value={at ? workspaceKey(at) : ''}>{at.worktreeId}</option>
            )}
            {spaces.map((x) => (
              <option key={workspaceKey(x)} value={workspaceKey(x)}>
                {x.label}
              </option>
            ))}
          </select>
        </details>
      ) : (
        room && (
          <button onClick={() => r.edit({ room: room.id })}>
            {t('room.space')} · {new Set(room.participants.flatMap((x) => (x.ref ? [workspaceKey(x.ref)] : []))).size}
          </button>
        )
      )}
      <button aria-expanded={showRuns} onClick={() => setShowRuns(!showRuns)}>
        {t('room.sessions')} · {direct.length + workers.length}
      </button>
    </div>
  )
}

function roomSessions(model: RoomViewModel) {
  const { p, members, spaces, data, t, showRuns, direct, workers } = model
  return (
    <>
      {showRuns && (
        <div className="room-sessions">
          {!direct.length && !workers.length && <p>{t('room.noSessions')}</p>}
          {workers.toReversed().map(({ hostId, worktreeId, sessionId, ...w }) => (
            <button
              key={w.id}
              disabled={!worktreeId}
              onClick={() => worktreeId && p.openSession({ hostId, worktreeId, sessionId })}
            >
              <b>{members.find((m) => m.id === w.memberId)?.name ?? w.agent}</b>
              <span>{w.title}</span>
              <small>
                {[
                  w.agent,
                  worktreeId && labelFor(spaces, { hostId, worktreeId }),
                  t(w.asks ? 'room.workerAsks' : `room.task.${w.state}`),
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </small>
            </button>
          ))}
          {direct
            .slice()
            .reverse()
            .map((s) => {
              const run = data.runs.findLast((x) => x.sessionId === s.sessionId)
              return (
                <button key={s.sessionId} onClick={() => p.openSession(s)}>
                  <b>{members.find((m) => m.id === s.memberId)?.name ?? s.agent}</b>
                  <span>{data.messages.find((m) => m.id === s.threadId)?.text.slice(0, 60)}</span>
                  <small>
                    {[s.model ?? s.agent, s.effort, labelFor(spaces, s), run && t(`room.${run.state}`)]
                      .filter(Boolean)
                      .join(' · ')}
                  </small>
                </button>
              )
            })}
        </div>
      )}
    </>
  )
}

function roomLog(model: RoomViewModel, title: string) {
  const { p, thread, t, dm, lead, log, lines, stickRef, scrolled, messages, byThread, isShown, openThread } = model
  const line = (msg: ChannelMessage) => messageLine(model, msg)
  return (
    <div
      role="log"
      className="room-log"
      ref={log}
      onScroll={(e) => {
        const el = e.currentTarget
        if (!el.clientHeight) return
        scrolled.current = el.scrollTop
        stickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 72
      }}
    >
      {!messages.length && (
        <div className="room-intro">
          <h2>{dm?.name ?? title}</h2>
          {p.workflows.some(
            (w) =>
              w.on &&
              w.chatRule &&
              lead &&
              (w.scope === 'member'
                ? w.ownerId === lead.id
                : p.teams.some((team) => team.id === w.ownerId && team.memberIds.includes(lead.id))),
          ) && <p>{t('room.routeHelp')}</p>}
          <p>{dm ? dm.role : t('room.help', { name: lead?.name ?? '…' })}</p>
        </div>
      )}
      <div ref={lines}>
        {thread
          ? messages.map((m) =>
              m.id === thread ? (
                <div key={m.id} className="room-root">
                  {line(m)}
                  <small>{t('room.replyCount', { count: messages.length - 1 })}</small>
                </div>
              ) : (
                line(m)
              ),
            )
          : messages
              .filter((m) => m.threadId === m.id)
              .map((m) => {
                const replies = byThread.get(m.id) ?? []
                const firstReplies = replies.filter(isShown)
                const more = replies.length - firstReplies.length
                return (
                  <section key={m.id}>
                    {line(m)}
                    {firstReplies.map(line)}
                    <button className="room-thread" onClick={() => openThread(m.id)}>
                      {more ? t('room.replies', { count: more }) : t('room.reply')}
                    </button>
                  </section>
                )
              })}
      </div>
    </div>
  )
}

function roomComposer(model: RoomViewModel, title: string) {
  const { r, members, room, thread, t, dm, participants, lead, busy, error, input, invited, menu, messages, at, send } =
    model
  const root = messages.find((m) => m.id === thread)
  const explicit = dm ? [] : mentions(r.draft, participants, false, invited)
  const recipients = explicit.length
    ? explicit
    : lead
      ? [
          defaultRecipient(
            lead.id,
            root,
            participants.map((m) => m.id),
          ),
        ]
      : []
  const missing = recipients.filter((id) => (dm ? !at : !room?.participants.find((x) => x.memberId === id)?.ref))
  return (
    <form
      className="room-compose"
      onSubmit={(e) => {
        e.preventDefault()
        void send()
      }}
    >
      {error && <div role="alert">{error}</div>}
      {missing.length > 0 && (
        <small>
          {t('room.recordOnly', { names: missing.map((id) => members.find((m) => m.id === id)?.name).join(', ') })}
        </small>
      )}
      <DagStarter room={r} input={input} />
      {menu.menu}
      <textarea
        ref={input}
        aria-label={t('room.message')}
        placeholder={thread ? t('room.reply') : t('room.placeholder', { name: title })}
        maxLength={16000}
        value={r.draft}
        readOnly={busy}
        {...menu.aria}
        onChange={(e) => {
          r.write(e.target.value)
          menu.update(e.currentTarget)
        }}
        onSelect={(e) => {
          if (!(e.nativeEvent as InputEvent).isComposing) menu.update(e.currentTarget)
        }}
        onCompositionStart={menu.dismiss}
        onCompositionEnd={(e) => menu.update(e.currentTarget)}
        onBlur={menu.dismiss}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing || e.keyCode === 229 || menu.key(e)) return
          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && e.keyCode !== 229) {
            e.preventDefault()
            void send()
          }
        }}
      />
      <div>
        {!dm && (
          <button
            type="button"
            title={t('room.mention')}
            onClick={() => {
              const el = input.current
              if (!el || busy) return
              // 커서 자리에 @를 넣어 직접 쓴 것과 같은 목록을 연다.
              const at = el.selectionStart
              const lead = at && !/\s/.test(r.draft[at - 1]!) ? ' @' : '@'
              r.write(r.draft.slice(0, at) + lead + r.draft.slice(el.selectionEnd))
              requestAnimationFrame(() => {
                el.focus()
                el.setSelectionRange(at + lead.length, at + lead.length)
                menu.update(el)
              })
            }}
          >
            @
          </button>
        )}
        <small>
          {recipients.map((id) => members.find((m) => m.id === id)?.name).join(', ')} ·{' '}
          {t(thread ? 'room.thread' : 'room.newThread')}
        </small>
        <button className="room-send" type="submit" disabled={busy || !r.draft.trim()} aria-label={t('agent.send')}>
          <ArrowUpIcon size={18} />
        </button>
      </div>
    </form>
  )
}

export function RoomDialog(p: Props) {
  const d = p.rooms.dialog!
  return <Configure {...p} room={p.rooms.data.rooms.find((r) => r.id === d.room)} />
}
