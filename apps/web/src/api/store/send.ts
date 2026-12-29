import { uiText } from '../../i18n/server-text.js'
import type { AgentTab, QueueOutcome, AgentOptions } from '../store-types.js'
import {
  isRetiredAgent,
  type AgentAnswer,
  type AnswerOutcome,
  type PermissionMode,
  type QueueAction,
} from '@pitter/protocol'
import { ApiFailure } from '../client.js'
import { paneKey } from '../../terminal/pane-layout.js'
import { newId } from './helpers.js'
import type { StoreContext } from './context.js'

type PromptTarget = string | { hostId: string; sessionId: string }

// One decision across tabs and remounted threads, even if the second click chooses a different option.
function reserveDecision(ctx: StoreContext, key: string) {
  if (ctx.state.pendingDecisions?.has(key)) return
  ctx.set({ pendingDecisions: new Set(ctx.state.pendingDecisions).add(key) })
  return () => {
    const pendingDecisions = new Set(ctx.state.pendingDecisions)
    pendingDecisions.delete(key)
    ctx.set({ pendingDecisions })
  }
}

function canSend(ctx: StoreContext, tab: AgentTab) {
  return (
    !isRetiredAgent(tab.agent) &&
    tab.pendingText === undefined &&
    !ctx.state.disconnected &&
    !ctx.state.hosts.some((h) => h.id === tab.hostId && h.state !== 'connected')
  )
}

function localDelivery(ctx: StoreContext) {
  const attempts = new Map<string, { id: string; content: string; sending: boolean; held?: string[] }>()
  const fileIds = new WeakMap<File, string>()
  function fileId(file: File) {
    const id = fileIds.get(file) ?? crypto.randomUUID()
    fileIds.set(file, id)
    return id
  }
  return (
    tab: AgentTab,
    text: string,
    files: File[],
    post: (held?: string[], reqId?: string) => Promise<boolean>,
    failed: (e: unknown) => boolean,
  ) => {
    const tabId = tab.id
    const previous = attempts.get(tabId)
    if (previous?.sending) return false
    for (const key of attempts.keys()) if (!ctx.agentTab(key)) attempts.delete(key)
    const content = JSON.stringify([
      tab.hostId,
      tab.worktreeId,
      tab.memberId,
      tab.permissionMode,
      tab.sessionId,
      tab.agent,
      tab.model,
      tab.effort,
      text,
      files.map(fileId),
    ])
    const attempt = previous?.content === content ? previous : { id: crypto.randomUUID(), content, sending: true }
    attempt.sending = true
    attempts.set(tabId, attempt)
    if (!tab.sessionId) ctx.patchTab(tabId, { pendingText: text })
    const send = async () => {
      if (files.length && !attempt.held) {
        const held = await Promise.all(files.map((f) => ctx.client.holdFile(f)))
        attempt.held = held.map((h) => h.id)
      }
      const timer = setTimeout(() => {
        const pending = ctx.pendingAgent.get(attempt.id)
        ctx.pendingAgent.delete(attempt.id)
        pending?.reject(new Error(uiText('storeError.noResponse')))
      }, 60000)
      try {
        return await post(attempt.held, attempt.id)
      } finally {
        clearTimeout(timer)
      }
    }
    const sent = send()
    return sent.then(
      (ok) => {
        attempts.delete(tabId)
        return ok
      },
      (error: unknown) => {
        attempt.sending = false
        if (error instanceof ApiFailure && error.error.code !== 'outcome_unknown') attempts.delete(tabId)
        return failed(error)
      },
    )
  }
}

function waitForReply(ctx: StoreContext, reqId: string) {
  const done = ctx.request(reqId)
  const timer = setTimeout(() => ctx.pendingAgent.get(reqId)?.reject(new Error(uiText('storeError.noResponse'))), 30000)
  return done.finally(() => {
    clearTimeout(timer)
    ctx.pendingAgent.delete(reqId)
  })
}

export function sendActions(ctx: StoreContext) {
  const deliver = localDelivery(ctx)
  return {
    sendAgent: (
      tabId: string,
      text: string,
      files: File[] = [],
      queue = true,
      pinned = false,
      handoff?: import('@pitter/protocol').HandoffRequest,
    ): boolean | Promise<boolean> => {
      const tab = ctx.agentTab(tabId)
      if (!tab || !canSend(ctx, tab)) return false
      if (!tab.sessionId && !tab.assistant && !tab.worktreeId) {
        ctx.notify(new Error(uiText('storeError.unknownTree')))
        return false
      }
      if (tab.sessionId) ctx.agentSessions.get(paneKey({ hostId: tab.hostId, terminalId: tab.sessionId }))?.resume?.()
      const local = ctx.state.hosts.some((h) => h.id === tab.hostId && h.localChat)
      const delivery = queue ? {} : { immediate: true as const }
      const post = (held?: string[], reqId = newId('req')): Promise<boolean> => {
        const extra = { reqId, text, ...(held ? { files: held } : {}) }
        const done = waitForReply(ctx, reqId)
        const picks = {
          ...(tab.permissionMode ? { permissionMode: tab.permissionMode } : {}),
          ...(pinned ? { pinned: true } : {}),
        }
        if (tab.sessionId)
          ctx.client.send({
            v: 1,
            type: 'agent.send',
            hostId: tab.hostId,
            sessionId: tab.sessionId,
            ...delivery,
            ...extra,
          })
        else if (tab.assistant)
          ctx.client.send({ v: 1, type: 'agent.assistant', hostId: tab.hostId, ...extra, ...picks })
        else
          ctx.client.send({
            v: 1,
            type: 'agent.create',
            ...(handoff ? { handoff } : {}),
            hostId: tab.hostId,
            worktreeId: tab.worktreeId!,
            agent: tab.agent,
            ...extra,
            ...(tab.model ? { model: tab.model } : {}),
            ...(tab.effort ? { effort: tab.effort } : {}),
            ...picks,
            ...(tab.memberId ? { memberId: tab.memberId } : {}),
          })
        return done.then((m) => {
          if (m.type === 'agent.created')
            ctx.patchTab(tabId, {
              sessionId: m.sessionId,
              comparison: undefined,
              pendingText: undefined,
              ...(m.switched
                ? {
                    agent: m.switched.agent,
                    model: m.switched.model,
                    effort: undefined,
                    permissionMode: 'ask' as const,
                    usageNotice: m.switched.notice,
                  }
                : {}),
            })
          return true
        })
      }
      const failed = (e: unknown) => {
        if (!tab.sessionId)
          ctx.patchTab(tabId, {
            pendingText: undefined,
            comparison: e instanceof ApiFailure && e.error.code !== 'outcome_unknown' ? tab.comparison : undefined,
          })
        ctx.notify(e)
        return false
      }
      if (local) return deliver(tab, text, files, post, failed)
      if (!files.length) {
        if (tab.sessionId) return post().catch(failed)
        ctx.patchTab(tabId, { pendingText: text })
        void post().catch(failed)
        return true
      }
      if (!tab.sessionId) ctx.patchTab(tabId, { pendingText: text })
      return Promise.all(files.map((f) => ctx.client.holdFile(f)))
        .then((held) => post(held.map((h) => h.id)))
        .catch(failed)
    },
    retryLimit: (tabId: string, itemId: string) => retryLimit(ctx, tabId, itemId),
    stopAgent: async (tabId: string, stopId?: string, turnId?: string) => {
      const tab = ctx.agentTab(tabId)
      if (!tab?.sessionId || ctx.state.disconnected) throw new Error(uiText('storeError.reconnecting'))
      const reqId = newId('req')
      const done = ctx.request(reqId)
      const ref = { v: 1 as const, hostId: tab.hostId, sessionId: tab.sessionId, reqId }
      const timer = setTimeout(
        () => ctx.pendingAgent.get(reqId)?.reject(new Error(uiText('storeError.serverLost'))),
        40000,
      )
      try {
        ctx.client.send(
          stopId
            ? { ...ref, type: 'agent.forceStop', stopId }
            : { ...ref, type: 'agent.stop', ...(turnId ? { turnId } : {}) },
        )
        await done
      } finally {
        clearTimeout(timer)
        ctx.pendingAgent.delete(reqId)
      }
    },
    approve: async (target: PromptTarget, itemId: string, revision: number, optionId: string): Promise<boolean> => {
      const tab = typeof target === 'string' ? ctx.agentTab(target) : target
      if (!tab?.sessionId || ctx.state.disconnected) return false
      const release = reserveDecision(ctx, JSON.stringify([tab.hostId, tab.sessionId, itemId, revision]))
      if (!release) return false
      const reqId = newId('req')
      const done = ctx.request(reqId)
      const timer = setTimeout(
        () => ctx.pendingAgent.get(reqId)?.reject(new Error(uiText('storeError.approval'))),
        30000,
      )
      try {
        ctx.client.send({
          v: 1,
          type: 'agent.approve',
          reqId,
          hostId: tab.hostId,
          sessionId: tab.sessionId,
          itemId,
          revision,
          optionId,
        })
        await done
        return true
      } catch (e) {
        ctx.notify(e)
        return false
      } finally {
        clearTimeout(timer)
        ctx.pendingAgent.delete(reqId)
        release()
      }
    },
    answer: async (
      target: PromptTarget,
      itemId: string,
      revision: number,
      answers: AgentAnswer[],
    ): Promise<AnswerOutcome> => {
      const tab = typeof target === 'string' ? ctx.agentTab(target) : target
      if (!tab?.sessionId || ctx.state.disconnected) return 'failed'
      const reqId = newId('req')
      const done = waitForReply(ctx, reqId)
      const { hostId, sessionId } = tab
      ctx.client.send({ v: 1, type: 'agent.answer', reqId, hostId, sessionId, itemId, revision, answers })
      try {
        await done
        return 'sent'
      } catch (e) {
        // 서버의 답이 아니면 답을 기다리다 연결이 끊긴 것이다.
        const code = e instanceof ApiFailure ? e.error.code : 'outcome_unknown'
        if (code === 'outcome_unknown') return 'unknown'
        if (code === 'request_gone') return 'gone'
        if (code === 'answer_unsupported') return 'unsupported'
        ctx.notify(e)
        return 'failed'
      }
    },
    /** 대기 중인 메시지를 다룬다. 바뀐 목록은 구독으로 온다. */
    changeQueue: async (tabId: string, action: QueueAction): Promise<QueueOutcome> => {
      const tab = ctx.agentTab(tabId)
      if (!tab?.sessionId || ctx.state.disconnected) return 'failed'
      const reqId = newId('req')
      const done = waitForReply(ctx, reqId)
      ctx.client.send({ v: 1, type: 'agent.queue', reqId, hostId: tab.hostId, sessionId: tab.sessionId, action })
      try {
        await done
        return 'done'
      } catch (e) {
        const code = e instanceof ApiFailure ? e.error.code : 'outcome_unknown'
        if (code === 'outcome_unknown') return 'unknown'
        if (code === 'request_gone') return 'gone'
        if (code === 'conflict') return 'changed'
        ctx.notify(e)
        return 'failed'
      }
    },
    /** 모델 목록. 세션이 있으면 세션 옵션, 없으면 워크트리의 모델 목록을 읽는다. */
    ...optionActions(ctx),
  }
}

async function retryLimit(ctx: StoreContext, tabId: string, itemId: string) {
  const tab = ctx.agentTab(tabId)
  if (!tab?.sessionId || ctx.state.disconnected) throw new Error(uiText('storeError.reconnecting'))
  const reqId = newId('req')
  const done = ctx.request(reqId)
  const timer = setTimeout(() => ctx.pendingAgent.get(reqId)?.reject(new Error(uiText('limit.failed'))), 120000)
  try {
    ctx.client.send({ v: 1, type: 'agent.retryLimit', reqId, hostId: tab.hostId, sessionId: tab.sessionId, itemId })
    await done
  } finally {
    clearTimeout(timer)
    ctx.pendingAgent.delete(reqId)
  }
}

function optionActions(ctx: StoreContext) {
  return {
    agentOptions: async (tabId: string): Promise<AgentOptions> => {
      const tab = ctx.agentTab(tabId)
      if (!tab) return { models: [], current: {}, permissionModes: [] }
      const m = await ctx.readOptions(tab)
      const current = tab.sessionId
        ? m.current
        : {
            ...(tab.model ? { model: tab.model } : {}),
            ...(tab.effort ? { effort: tab.effort } : {}),
            ...(tab.permissionMode ? { permissionMode: tab.permissionMode } : {}),
          }
      return { models: m.models, current, permissionModes: m.permissionModes }
    },
    /** 권한을 바꾼다. 열린 채팅이면 기기가 받아들인 뒤에만 true다. 화면이 실제보다 좁은 권한을 보이면 안 된다. */
    setPermission: async (tabId: string, mode: PermissionMode): Promise<boolean> => {
      const tab = ctx.agentTab(tabId)
      if (!tab || (tab.assistant && mode !== 'ask')) return false
      if (!tab.sessionId) {
        ctx.patchTab(tabId, { permissionMode: mode })
        return true
      }
      if (ctx.state.disconnected) {
        ctx.notify(new Error(uiText('storeError.reconnecting')))
        return false
      }
      const reqId = newId('req')
      const done = waitForReply(ctx, reqId)
      ctx.client.send({
        v: 1,
        type: 'agent.setOption',
        reqId,
        hostId: tab.hostId,
        sessionId: tab.sessionId,
        key: 'permissionMode',
        value: mode,
      })
      return done.then(
        () => true,
        (e: unknown) => {
          ctx.notify(e)
          return false
        },
      )
    },
    setAgentOption: async (tabId: string, key: 'model' | 'effort', value: string): Promise<boolean> => {
      const tab = ctx.agentTab(tabId)
      if (!tab || tab.pendingText !== undefined) return false
      if (tab.sessionId) {
        if (ctx.state.disconnected) {
          ctx.notify(new Error(uiText('storeError.reconnecting')))
          return false
        }
        const reqId = newId('req')
        const done = waitForReply(ctx, reqId)
        ctx.client.send({
          v: 1,
          type: 'agent.setOption',
          reqId,
          hostId: tab.hostId,
          sessionId: tab.sessionId,
          key,
          value,
        })
        try {
          await done
        } catch (e) {
          ctx.notify(e)
          return false
        }
      }
      if (key === 'model' && tab.model !== value) {
        ctx.set({
          tabs: ctx.state.tabs.map((t) => {
            if (t.id !== tabId || t.kind !== 'agent') return t
            const { effort: _, ...rest } = t
            return { ...rest, model: value }
          }),
        })
      } else ctx.patchTab(tabId, { [key]: value })
      return true
    },
    /** orca 세션을 닫고 탭도 닫는다. */
    closeAgentSession: (tabId: string) => {
      const tab = ctx.agentTab(tabId)
      if (!tab) return
      ctx.actions().closeTab(tabId)
      if (!tab.assistant && tab.sessionId)
        ctx.client.send({ v: 1, type: 'agent.close', hostId: tab.hostId, sessionId: tab.sessionId })
    },
    /** 새 터미널의 생성과 첫 메시지 전달 결과를 따로 확인한다. */
  }
}
