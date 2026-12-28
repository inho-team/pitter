import {
  type DagAction,
  type WorkflowInput,
  type WorkflowScope,
  type VideoJob,
  type VideoJobCreate,
} from '@pitter/protocol'
import type { StoreContext } from './context.js'

export function workflowActions(ctx: StoreContext) {
  const { dag } = ctx.client.workflows
  return {
    refreshStudio: async () => {
      const { video, scenes } = ctx.client
      const jobs = ctx.state.videoJobs,
        before = ctx.state.scenes
      await Promise.all([
        video.snapshot().then((snap) => {
          if (ctx.state.videoJobs === jobs) ctx.set({ videoJobs: snap.jobs, videoStatus: snap.status })
        }),
        scenes.snapshot().then((snap) => {
          if (ctx.state.scenes === before) ctx.syncScenes(snap)
        }),
      ])
    },
    dag: dag
      ? {
          plan: async (id: string, brief: string) => {
            const snap = await ctx.flowsCall(dag.plan(id, brief))
            return snap.runs.findLast((r) => r.workflowId === id && r.kind === 'dag')?.id
          },
          act: (id: string, action: DagAction) => ctx.flowsCall(dag.act(id, action)),
        }
      : undefined,
    ensureWorkflow: async (scope: WorkflowScope, ownerId: string): Promise<string | undefined> => {
      const snap = await ctx.flowsCall(ctx.client.workflows.ensure(scope, ownerId))
      return snap.workflows.find((w) => !w.process && w.scope === scope && w.ownerId === ownerId)?.id
    },
    /** 워크플로우 편집기를 연다. */
    openWorkflow: async (scope: WorkflowScope, ownerId: string): Promise<void> => {
      const id = await ctx.actions().ensureWorkflow(scope, ownerId)
      if (id) ctx.set({ editor: { workflowId: id } })
    },
    selectProcess: (workflowId: string, runId?: string) =>
      ctx.set({ editor: { workflowId, ...(runId ? { runId } : {}) } }),
    addProcess: async (scope: WorkflowScope, ownerId: string, input: WorkflowInput, openEditor = true) => {
      const snap = await ctx.flowsCall(ctx.client.workflows.ensure(scope, ownerId, input))
      const wf = snap.workflows.at(-1)
      if (wf && openEditor) ctx.set({ editor: { workflowId: wf.id } })
    },
    removeProcess: async (id: string) => {
      const removed = ctx.state.workflows.find((x) => x.id === id)
      const snap = await ctx.flowsCall(ctx.client.workflows.remove(id))
      if (ctx.state.editor?.workflowId === id) {
        const next = snap.workflows.find(
          (w) => !w.process && w.scope === removed?.scope && w.ownerId === removed.ownerId,
        )
        ctx.set({ editor: next ? { workflowId: next.id } : null })
      }
    },
    closeWorkflow: () => ctx.set({ editor: null }),
    saveWorkflow: (id: string, input: WorkflowInput) =>
      ctx.flowsCall(ctx.client.workflows.save(id, input)).then(() => {}),
    setWorkflowOn: (id: string, on: boolean) => ctx.flowsCall(ctx.client.workflows.setOn(id, on)).then(() => {}),
    runWorkflow: (id: string) => ctx.flowsCall(ctx.client.workflows.run(id)).then(() => {}),
    decideRun: (runId: string, option: string) =>
      ctx.flowsCall(ctx.client.workflows.decide(runId, option)).then(() => {}),
    cancelRun: (runId: string) => ctx.flowsCall(ctx.client.workflows.cancel(runId)).then(() => {}),
    /** 영상 작업을 시작한다. 밀어 주는 목록보다 먼저 답이 오면 그 작업을 넣어 둔다. */
    startVideo: async (q: VideoJobCreate): Promise<VideoJob> => {
      const job = await ctx.client.video.create(q)
      ctx.putVideo(job)
      return job
    },
    cancelVideo: async (id: string): Promise<void> => ctx.putVideo(await ctx.client.video.cancel(id)),
    /**
     * 담당 팀원에게 티켓을 시킨다: 팀원 탭을 열고 티켓 프롬프트를 보낸 뒤 In progress로 옮긴다.
     * 살아 있는 세션이면 그 세션에, 없으면 새 세션(첫 메시지에 지시문)으로 간다.
     */
  }
}
