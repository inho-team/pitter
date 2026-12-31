import { AssistantVoiceSend } from './AssistantVoiceSend.js'
import { TodayCard } from './TodayCard.js'
import { DelegationPanel } from './DelegationPanel.js'
import { ChatHandoff } from './ChatHandoff.js'
import { useViewing } from '../api/use-viewing.js'
import { useStop } from './use-stop.js'
import { useState } from 'react'
import { PreviewScope } from './LinkPreview.js'
import { ChatFiles } from './ChatFiles.js'
import { revealMessage } from './reply.js'
import { PendingPrompts } from './PendingPrompts.js'
import { TurnActivity } from './ChatProgress.js'
import { ToolOutputContext } from './ToolLines.js'
import { Transcript } from './Transcript.js'
import { handleMemory } from './assistant-entry.js'
import { memoryCommand, visibleRequest } from '@pitter/protocol'
import { ChatComputer } from '../computer/ChatComputer.js'
import { CheckpointButton } from '../git/CheckpointButton.js'
import { AgentItems } from './AgentItems.js'
import { assistantName } from './Assistant.js'
import { Composer } from './Composer.js'
import { engineOf } from './EngineMark.js'
import { ModelMenu } from './ModelMenu.js'
import { PermissionMenu } from './PermissionMenu.js'
import { canSendHead } from './queue-send.js'
import { QueueList } from './QueueList.js'
import { useAgentPane, type PaneProps, type PaneModel } from './use-agent-pane.js'

function HistoryHeader(data: PaneModel) {
  const { tab, t, sessionId, currentSession, view, ended, offline, earlier, items } = data
  return (
    <>
      {' '}
      {!data.retired &&
        !offline &&
        !ended &&
        !view.working &&
        view.items.length === 0 &&
        tab.pendingText === undefined && (
          <div style={{ color: 'var(--muted)', textAlign: 'center', paddingTop: 40 }}>
            {sessionId && !currentSession?.view
              ? t('agent.connecting')
              : tab.assistant
                ? t('assistant.welcome')
                : t('agent.empty')}
          </div>
        )}
      {!view.history && items[0]?.historical && <div className="history-start">{t('agent.historyStart')}</div>}
      {view.history && (
        <button
          type="button"
          ref={earlier}
          className="history-load"
          onClick={view.history.load}
          disabled={offline || !!ended || view.history.state === 'loading'}
        >
          {t(
            view.history.state === 'failed'
              ? 'agent.olderFailed'
              : view.history.state === 'loading'
                ? 'agent.olderLoading'
                : 'agent.older',
          )}
        </button>
      )}
    </>
  )
}
function retryAction(data: PaneModel) {
  if (data.retired || data.local) return {}
  return { retryLimit: (itemId: string) => data.store.retryLimit(data.tabId, itemId) }
}
function Messages(data: PaneModel) {
  const { store, hostId, worktreeId, active, mobile, view, ended, offline, transcript } = data
  const { sessionId, settings, loaded, reading, readTool } = data
  const { onApprove, onAnswer, visuals, review, items, marker } = data
  return (
    <ToolOutputContext.Provider value={readTool}>
      <PreviewScope
        client={store.client}
        host={hostId}
        enabled={!!sessionId && reading && !offline && loaded && settings.nativeChatLinkPreviews}
      >
        <AgentItems
          {...retryAction(data)}
          checkpoint={
            sessionId && worktreeId && !offline
              ? (turnId) => (
                  <CheckpointButton
                    client={store.client}
                    at={{ hostId, worktreeId }}
                    phone={mobile}
                    turn={{ sessionId, turnId }}
                  />
                )
              : undefined
          }
          startedAt={active && !offline && !ended ? view.startedAt : undefined}
          pr={review?.host === hostId && review.tree === worktreeId ? (review.pr ?? undefined) : undefined}
          newAt={marker.id}
          gaps={view.gaps}
          paged={!!view.history || !!items[0]?.historical}
          items={transcript}
          mobile={mobile}
          working={view.working}
          visuals={visuals}
          onApprove={onApprove}
          onAnswer={onAnswer}
          offline={data.retired || offline || !!ended}
        />
      </PreviewScope>
    </ToolOutputContext.Provider>
  )
}
function VoiceChoice({ tab, active, mobile, offline, ended, store, pending, view }: PaneModel) {
  if (!tab.assistant || !active || mobile || offline || ended) return null
  return (
    <AssistantVoiceSend
      key={JSON.stringify([tab.id, tab.sessionId])}
      store={store}
      busy={!!(pending.length || view.working || view.sending || tab.pendingText)}
    />
  )
}
function History(data: PaneModel) {
  const {
    store,
    tab,
    active,
    mobile,
    t,
    hostId,
    worktreeId,
    view,
    ended,
    offline,
    scroller,
    navigation,
    reply,
    log,
    stick,
    pending,
    transcript,
  } = data

  return (
    <>
      {tab.assistant && active && <TodayCard store={store} />}
      {!data.retired && <VoiceChoice {...data} />}
      <ChatFiles store={store} hostId={hostId} worktreeId={active && !offline ? worktreeId : undefined}>
        <Transcript
          jumpStart={!offline && !ended && view.history?.state !== 'loading' ? view.history?.jump : undefined}
          navigationRef={navigation}
          {...(!data.retired && { reply })}
          items={transcript}
          scroller={scroller}
          log={log}
          stick={stick}
          mobile={mobile}
        >
          <HistoryHeader {...data} />
          <Messages {...data} />
          {active && !offline && !ended && !pending.length && (
            <TurnActivity
              agent={tab.agent}
              items={transcript}
              sending={tab.pendingText !== undefined && !view.items.length}
              working={view.working}
            />
          )}
          {offline && <div role="status">{t('agent.reconnecting')}</div>}
          {!offline && ended && (
            <div style={{ fontSize: 12, color: 'var(--redtext)', textAlign: 'center' }}>
              {t('agent.ended', { reason: ended })}
            </div>
          )}
        </Transcript>
      </ChatFiles>
    </>
  )
}
function Controls(data: PaneModel) {
  const {
    store,
    tab,
    active,
    mobile,
    hostId,
    sessionId,
    view,
    ended,
    offline,
    queueControls,
    tabId,
    onApprove,
    onAnswer,
    onQueueNote,
    pending,
    dock,
    tight,
  } = data
  return (
    <>
      <div ref={dock} className="chat-dock" data-prompts={pending.length || undefined}>
        {view.queue && (
          <QueueList
            ref={queueControls}
            queue={view.queue}
            waitForReply={data.local}
            agent={tab.agent}
            working={view.working}
            tight={tight}
            mobile={mobile}
            disabled={offline || !!ended}
            onAction={(action) => store.changeQueue(tabId, action)}
            onNote={onQueueNote}
            {...(tab.assistant ? { visible: visibleRequest } : {})}
          />
        )}
        <PendingPrompts
          store={store}
          scope={[hostId, sessionId]}
          items={tab.assistant ? pending.filter((i) => i.kind !== 'approval') : pending}
          mobile={mobile}
          disabled={!active || offline || !!ended}
          onApprove={onApprove}
          onAnswer={onAnswer}
        />
        {sessionId && data.view.items.some((i) => i.handoff?.from.sessionId === sessionId) ? (
          <div>{data.t('control.readonly')}</div>
        ) : (
          <Input {...data} />
        )}
      </div>
    </>
  )
}
function inputSources(data: PaneModel) {
  const { store, active, hostId, sessionId, worktreeId, ended, offline, people } = data
  if (!active || offline || ended) return {}
  return {
    people,
    ...(worktreeId ? { files: store.client.files, skills: store.workspaceSkills, hostId, worktreeId } : {}),
    ...(sessionId ? { commands: store.agentCommands, hostId, sessionId } : {}),
  }
}
function modelPicker(data: PaneModel) {
  const { store, tab, menu, models, setCurrent, picking, setPicking, closeMenu, modelId, effortId } = data
  return menu === 'model' ? (
    <ModelMenu
      agent={tab.agent}
      models={models}
      current={{ ...(modelId ? { model: modelId } : {}), ...(effortId ? { effort: effortId } : {}) }}
      disabled={picking}
      onPick={async (key, value) => {
        if (picking) return
        setPicking(true)
        try {
          if (!(await store.setAgentOption(tab.id, key, value))) return
          setCurrent((c) => {
            if (key === 'model' && value !== modelId) {
              const { effort: _, ...rest } = c
              return { ...rest, model: value }
            }
            return { ...c, [key]: value }
          })
          if (key === 'effort') closeMenu()
        } finally {
          setPicking(false)
        }
      }}
      onDismiss={closeMenu}
    />
  ) : null
}
function modelLabels({ model, modelId, effort, effortShort }: PaneModel) {
  return {
    ...(model?.label || modelId ? { modelLabel: model?.label ?? modelId } : {}),
    ...(effort ? { effortLabel: effort } : {}),
    ...(effortShort ? { effortShort } : {}),
  }
}
function questionWaits({ offline, ended, pending }: PaneModel) {
  return !offline && !ended && pending.some((i) => i.kind === 'question')
}
function composerDetails(data: PaneModel) {
  const { tree, wantsSuggestions, menuOpen, transcript, t, sessionId, pending, active, ended, offline, tab, view } =
    data
  return {
    recallItems: view.items.length ? transcript : undefined,
    suggestion: wantsSuggestions && !menuOpen && !pending.length ? view.promptSuggestion : undefined,
    details: tree ? [tree.displayName, tree.branch].filter(Boolean).join('  ·  ') : undefined,
    fixedModel: !!tab.assistant && !sessionId,
    waitForTurn: data.local && !view.queue,
    queueOnly: data.local,
    onPermissionClick: data.local ? undefined : () => data.toggle('permission'),
    agentName: tab.assistant ? assistantName(tab.title, t) : tab.memberId ? tab.title : engineOf(tab.agent).name,
    working: !offline && !ended && !!(view.working || view.sending || view.stopping),
    escapeStops: active && pending.length === 0,
    answerFirst: questionWaits(data),
    busy: offline || !!ended || tab.pendingText !== undefined,
    ...(view.contextPercent !== undefined ? { contextPercent: view.contextPercent } : {}),
    ...modelLabels(data),
  }
}
function Input(data: PaneModel) {
  if (data.tab.comparison)
    return (
      <div style={{ padding: 12, overflowWrap: 'anywhere' }}>
        {data.tab.pendingText === undefined && (
          <>
            <div>{data.t('compareModels.failed', { model: data.tab.title })}</div>
            <div style={{ maxHeight: '20vh', overflowY: 'auto', whiteSpace: 'pre-wrap' }}>{data.tab.comparison}</div>
            <button
              className="ui-btn"
              type="button"
              disabled={data.offline}
              onClick={() => {
                if (data.store.retryComparison(data.tab.id) === false)
                  data.store.notify(data.t('compareModels.unavailable'))
              }}
            >
              {data.t('compareModels.retry')}
            </button>
          </>
        )}
      </div>
    )
  return <ChatInput {...data} />
}
function ChatInput(data: PaneModel) {
  const [pinned, setPinned] = useState(false)
  const control = useStop(data)
  const {
    local,
    store,
    tab,
    active,
    mobile,
    settings,
    view,
    menu,
    modes,
    setCurrent,
    scroller,
    composer,
    queueControls,
    navigation,
    stick,
    closeMenu,
    toggle,
    permission,
    voice,
    pending,
    marker,
  } = data

  return (
    <>
      {!local && !tab.sessionId && settings.usage.routing && settings.usage.handoff && (
        <label style={{ fontSize: 12, padding: 6 }}>
          <input type="checkbox" checked={pinned} onChange={(e) => setPinned(e.target.checked)} />
          {data.t('usage.pin')} · {tab.agent}
        </label>
      )}
      {control.status}
      {tab.usageNotice && <div role="status">{tab.usageNotice}</div>}
      <Composer
        key={tab.id}
        handoff={<ChatHandoff data={data} />}
        memory={store.draftMemory(tab.id)}
        compareStore={local || tab.assistant || tab.memberId ? undefined : store}
        {...composerDetails(data)}
        starterStore={!tab.sessionId && tab.pendingText === undefined ? store : undefined}
        ref={composer}
        onReveal={(id) => {
          if (navigation.current) navigation.current.jump(id)
          else revealMessage(scroller.current, id)
        }}
        onDraftInput={marker.dismiss}
        {...inputSources(data)}
        agent={tab.agent}
        modelMenu={modelPicker(data)}
        onModelClick={() => toggle('model')}
        {...(permission ? { permission } : {})}
        permissionMenu={
          menu === 'permission' ? (
            <PermissionMenu
              modes={modes}
              current={permission}
              onPick={(mode) => {
                closeMenu()
                void store.setPermission(tab.id, mode).then((ok) => {
                  if (ok) setCurrent((c) => ({ ...c, permissionMode: mode }))
                })
              }}
              onDismiss={closeMenu}
            />
          ) : null
        }
        voice={voice}
        compact={mobile}
        {...(!local && view.queue && canSendHead(view.queue, tab.agent, view.working) && active && !pending.length
          ? { onSendHead: () => queueControls.current?.sendHead() }
          : {})}
        onSend={(text, files, queue) => {
          const command = tab.assistant && memoryCommand(text)
          if (command && files.length) {
            store.notify(data.t('assistant.noFiles'))
            return false
          }
          if (command) return handleMemory(store, command, data.t)
          if (settings.nativeChatScrollToLatestOnSend) stick.follow()
          return store.sendAgent(tab.id, text, files, local || queue, pinned)
        }}
        stopping={control.waiting}
        onStop={() => control.stop()}
      />
    </>
  )
}
/** Agent tab body (01-design-mockup section 4.2): a centered 736 conversation list plus the composer. */
export function AgentPane(props: PaneProps) {
  const data = useAgentPane({ ...props, mobile: props.mobile ?? false })
  const { store, t, offline, tabId, forking, setForking, canFork, mobile, hostId, sessionId } = data
  useViewing(store, hostId, sessionId, props.active && !offline && !data.ended && !!data.currentSession?.view)
  return (
    <div
      data-agent-pane
      className="chat"
      style={{ flex: 1, minWidth: 0, minHeight: 0, display: 'flex', flexDirection: 'column' }}
    >
      {data.canDelegate && <DelegationPanel data={data} />}
      {data.view.items.map(
        (i) =>
          i.handoff && (
            <details key={i.id}>
              <summary>
                {t('control.record', {
                  from: i.handoff.from.agent,
                  to: i.handoff.to.agent,
                  turns: i.handoff.turns,
                  tools: i.handoff.tools,
                })}
              </summary>
              {t('control.omitted', i.handoff.omitted)} · {t(`control.${i.handoff.strategy}`)}{' '}
              {i.handoff.edited && t('control.edited')}
              <button
                type="button"
                onClick={() =>
                  store.attachAgent(
                    hostId,
                    i.handoff!.from.sessionId === sessionId ? i.handoff!.to.sessionId : i.handoff!.from.sessionId,
                  )
                }
              >
                {t('control.link')}
              </button>
            </details>
          ),
      )}
      {!data.retired && data.tab.comparison && <ChatHandoff data={data} />}
      {canFork && (
        <button
          type="button"
          disabled={offline || forking}
          style={{
            alignSelf: 'flex-end',
            margin: '6px 12px 0',
            color: 'var(--muted)',
            fontSize: 12,
            padding: '6px 10px',
          }}
          onClick={async () => {
            setForking(true)
            try {
              await store.openAgentTerminal(tabId, true)
            } finally {
              setForking(false)
            }
          }}
        >
          {t('agent.forkTerminal')}
        </button>
      )}
      <History {...data} />
      {!data.retired && sessionId && (
        <ChatComputer store={store} hostId={hostId} sessionId={sessionId} mobile={mobile} />
      )}
      {data.retired ? (
        <div role="status" style={{ padding: '12px 16px', textAlign: 'center', color: 'var(--muted)' }}>
          {t('agent.retired')}
        </div>
      ) : (
        <Controls {...data} />
      )}
    </div>
  )
}
