import { useId, useRef, useState } from 'react'
import { useAdvancedMode } from '../settings/WorkspaceMode.js'
import { ContextMenu } from './ContextMenu.js'
import { ThreadPrompts } from './ThreadPrompts.js'
import { RoomSessions, RoomTeam } from './RoomTeam.js'
import { ReferenceLayout } from './RoomReference.js'
import { messageLine } from './RoomMessage.js'
import { type Props, type RoomViewProps, useRoomView, type RoomViewModel } from './use-room-view.js'
import { DagStarter } from './RoomWorkflows.js'
import { EmptyState } from './EmptyState.js'
import { StartExamples } from '../agent/StartExamples.js'
import { Configure } from './ChannelSetup.js'
import { isPending, memberLabel, defaultRecipient, mentions } from '@pitter/protocol'
import type { ChannelMessage } from '@pitter/protocol'
import { Avatar } from './AgentsPanel.js'
import { workspaceKey } from './panel-routing.js'
import { ArrowUpIcon, BackIcon, GearIcon, MoreIcon } from '../theme/icons.js'
import { Tabs } from '../theme/form.js'
import './rooms.css'

export function RoomView(props: RoomViewProps) {
  const model = useRoomView(props)
  const { p, r, room, t, dm, tab } = model
  const panel = useId()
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
              {p.members.length ? (
                <>
                  <button onClick={() => r.edit({})}>{t('room.new')}</button>
                  <span>{t('room.startChannel')}</span>
                </>
              ) : (
                <>
                  <button onClick={() => p.editMember('new')}>{t('left.addMember')}</button>
                  <span>{t('room.startBot')}</span>
                </>
              )}
              {!p.firstUse.hasTicket && (
                <>
                  <button onClick={p.firstUse.ticket}>{t('ticket.new')}</button>
                  <span>{t('room.startTicket')}</span>
                </>
              )}
              {p.firstUse.connect && (
                <>
                  <button onClick={p.firstUse.connect}>{t('add.folder')}</button>
                  <span>{t('settings.firstFolder')}</span>
                </>
              )}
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
      {roomDetails(model, panel)}
      {r.error && <div role="alert">{t('room.offline')}</div>}
      {/* The chat and the team form stay mounted so that drafts survive a tab change. */}
      <div
        id={panel + 'chat'}
        className="room-pane"
        role="tabpanel"
        aria-label={t('room.chatTab')}
        hidden={tab !== 'chat'}
      >
        <ReferenceLayout model={model}>
          {roomLog(model)}
          {roomComposer(model, title)}
        </ReferenceLayout>
      </div>
      <RoomTeam id={panel + 'team'} model={model} />
      {tab === 'workers' && (
        <div id={panel + 'workers'} className="room-pane" role="tabpanel" aria-label={t('room.sessions')}>
          <RoomSessions model={model} />
        </div>
      )}
    </>
  )
}

function roomHeader(model: RoomViewModel, title: string) {
  const { p, r, room, thread, t, dm, participants, closeThread } = model
  const active = model.messages.flatMap((m) => model.jobs.get(m.id) ?? []).filter(isPending)
  const current = active.find((run) => run.state === 'waiting') ?? active[0]
  return (
    <div className="ch-head">
      {p.start}
      {thread && (
        <button title={t('room.back')} onClick={closeThread}>
          <BackIcon size={18} />
        </button>
      )}
      <button className="ch-title" onClick={() => (dm ? r.edit({ person: dm.id }) : p.configureRoom(room!.id))}>
        {title}
        {thread ? ' / ' + t('room.thread') : ''}
      </button>
      {current && (
        <span className="room-activity">
          {t(`room.${current.state}`)} · {active.length}
        </span>
      )}
      <div className="room-people">
        {participants.slice(0, 5).map((m) => (
          <button key={m.id} title={m.name} aria-label={m.name} onClick={() => r.edit({ person: m.id })}>
            <Avatar m={m} size={26} font={12} />
          </button>
        ))}
      </div>
      <button title={t('room.configure')} onClick={() => (dm ? r.edit({ person: dm.id }) : p.configureRoom(room!.id))}>
        <GearIcon size={17} />
      </button>
      {p.end}
    </div>
  )
}

function DmLocation({ model }: { model: RoomViewModel }) {
  const { spaces, t, at, chooseLocation, thread } = model
  const advanced = useAdvancedMode()
  const trigger = useRef<HTMLButtonElement>(null)
  const [anchor, setAnchor] = useState<{ x: number; y: number; keyboard: boolean }>()
  const close = () => setAnchor(undefined)
  const current = (selected: boolean) => (!advanced && selected ? { shortcut: '✓' } : {})
  if (thread && !advanced) return null
  const location = t('room.changeLocation') + (at ? ' · ' + at.label : '')
  return (
    <>
      <button
        type="button"
        ref={trigger}
        disabled={!!thread}
        aria-haspopup="menu"
        aria-expanded={!!anchor}
        onClick={(e) => {
          const rect = e.currentTarget.getBoundingClientRect()
          setAnchor({ x: rect.left, y: rect.bottom, keyboard: e.detail === 0 })
        }}
      >
        {advanced ? (
          location
        ) : (
          <>
            <MoreIcon size={14} /> {t('room.dmMore')}
          </>
        )}
      </button>
      {anchor && !thread && (
        <ContextMenu
          {...anchor}
          {...(!advanced && { heading: location })}
          onPicked={() => {
            close()
            if (anchor.keyboard) trigger.current?.focus()
          }}
          onDismiss={close}
          items={[
            { label: t('room.unassigned'), ...current(!at), run: () => chooseLocation() },
            ...spaces.map((s) => ({ label: s.label, ...current(at === s), run: () => chooseLocation(s) })),
          ]}
        />
      )}
    </>
  )
}

function roomDetails(model: RoomViewModel, panel: string) {
  const { p, spaces, room, t, dm, tab, setTab, settingsTeams, direct, workers } = model
  const count = new Set(room?.participants.flatMap((x) => (x.ref ? [workspaceKey(x.ref)] : []))).size
  const teamDefault =
    count === 1 &&
    room?.participants.every(
      ({ memberId, ref }) =>
        ref &&
        settingsTeams.some(
          (team) =>
            team.defaultSpace &&
            team.memberIds.includes(memberId) &&
            workspaceKey(team.defaultSpace) === workspaceKey(ref),
        ),
    )
  return (
    <div className="room-meta">
      <Tabs
        label={t('room.views')}
        panel={panel + tab}
        value={tab}
        onPick={setTab}
        tabs={[
          { id: 'chat', label: t('room.chatTab') },
          ...(settingsTeams.length ? [{ id: 'team' as const, label: t('room.teamSettings') }] : []),
          { id: 'workers', label: t('room.sessions'), count: direct.length + workers.length },
        ]}
      />
      {dm && spaces.length ? (
        <DmLocation key={dm.id} model={model} />
      ) : (
        room &&
        count > 0 &&
        !teamDefault && (
          <button className="room-space" onClick={() => p.configureRoom(room.id, true)}>
            {t('room.space')} · {count}
          </button>
        )
      )}
    </div>
  )
}

export function roomLog(model: RoomViewModel) {
  const { p, thread, t, dm, lead, log, lines, stickRef, scrolled, messages, byThread, isShown, openThread } = model
  let previous: ChannelMessage | undefined
  const line = (msg: ChannelMessage) => {
    const grouped =
      !!previous &&
      previous.author === msg.author &&
      previous.id !== thread &&
      Math.abs(msg.at - previous.at) <= 300000 &&
      new Date(msg.at).toDateString() === new Date(previous.at).toDateString()
    previous = msg
    return messageLine(model, msg, grouped)
  }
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
        model.setAway(!stickRef.current)
      }}
    >
      {!messages.length && (
        <StartExamples
          icon={(dm ?? lead) && <Avatar m={(dm ?? lead)!} size={40} font={17} />}
          text={
            <>
              {dm ? dm.role && <p>{dm.role}</p> : <p>{t('room.help', { name: lead?.name ?? '…' })}</p>}
              {p.workflows.some(
                (w) =>
                  w.on &&
                  w.chatRule &&
                  lead &&
                  (w.scope === 'member'
                    ? w.ownerId === lead.id
                    : p.teams.some((team) => team.id === w.ownerId && team.memberIds.includes(lead.id))),
              ) && <p>{t('room.routeHelp')}</p>}
            </>
          }
          onPick={(text) => {
            model.r.write(model.r.draft.trim() ? model.r.draft + '\n' + text : text)
            model.input.current?.focus()
          }}
        />
      )}
      <div ref={lines}>
        {model.r.loadEarlier && (
          <button className="room-thread" onClick={model.r.loadEarlier}>
            {t('agent.older')}
          </button>
        )}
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
        {thread && p.visible !== false && <ThreadPrompts model={model} />}
      </div>
    </div>
  )
}

function RoomJump({ model }: { model: RoomViewModel }) {
  const { seen, messages, members, t, jump } = model
  const last = messages.at(-1)
  if (!last || !seen || seen === last.id) return null
  const author = members.find((m) => m.id === last.author)
  return (
    <button type="button" className="room-jump" aria-label={t('room.latest')} onClick={jump}>
      {author && <Avatar m={author} size={24} font={12} />}
      <span>
        {last.name || t('channel.me')} · {last.text.slice(0, 120)}
      </span>
    </button>
  )
}

export function roomComposer(model: RoomViewModel, title: string) {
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
      <RoomJump model={model} />
      {root && (
        <blockquote>
          {root.name || t('channel.me')} · {root.text.slice(0, 160)}
        </blockquote>
      )}
      {error && <div role="alert">{error}</div>}
      {missing.length > 0 && (
        <small>
          {t('room.recordOnly', { names: missing.map((id) => members.find((m) => m.id === id)?.name).join(', ') })}
        </small>
      )}
      {model.tooLong && (
        <div id={model.lengthHintId} role="alert">
          {t('room.tooLong')}
        </div>
      )}
      {menu.menu}
      <textarea
        ref={input}
        aria-label={t('room.message')}
        placeholder={thread ? t('room.reply') : t('room.placeholder', { name: title })}
        aria-invalid={model.tooLong || undefined}
        aria-describedby={model.tooLong ? model.lengthHintId : undefined}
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
      <div className="room-compose-tools">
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
        <DagStarter room={r} input={input} />
        <small>
          {recipients.map((id) => members.find((m) => m.id === id)?.name).join(', ')} ·{' '}
          {t(thread ? 'room.thread' : 'room.newThread')}
        </small>
        <button className="room-send" type="submit" disabled={!model.canSend} aria-label={t('agent.send')}>
          <ArrowUpIcon size={18} />
        </button>
      </div>
    </form>
  )
}

export function RoomDialog(p: Props) {
  return <Configure {...p} room={undefined} />
}
