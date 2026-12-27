import { randomUUID } from 'node:crypto'
import { realpathSync, statSync } from 'node:fs'
import { GameRegistry, GameService } from '@pitter/server'
import { sceneSummary, GameCommand, type UnityStudioResult } from '@pitter/protocol'
import { UnityAdapter, type UnitySettings } from '@pitter/game-unity'
import { batchEditor, studioImage, unityStudio } from '@pitter/game-unity/studio'

type Ports = {
  choose(): Promise<string | undefined>
  approve(project: string, operation: string, editor?: string): Promise<boolean>
  changed(): void
}

export function unityController(ports: Ports, editor?: UnitySettings['editor']) {
  let remote = false
  const native = unityStudio(
    {
      choose: () => ports.choose(),
      approve: (project, action, binary) =>
        ports.approve(project, remote ? 'Remote Studio · ' + action : action, binary),
    },
    editor,
  )
  let state: UnityStudioResult | undefined
  let selected: ReturnType<typeof identity> | undefined
  function identity(project: string) {
    if (realpathSync(project) !== project) throw new Error('Project changed.')
    const { dev, ino } = statSync(project, { bigint: true })
    return dev + ':' + ino
  }
  let lastEdit = 0
  let busy = false
  function update(part: Partial<UnityStudioResult>) {
    if (!state) return
    if (part.playing !== undefined || part.connected === false) {
      state = { project: state.project, version: state.version, agent: state.agent }
    }
    state = { ...state, ...part }
    ports.changed()
  }
  async function exclusive<T>(run: () => Promise<T>) {
    if (busy) throw new Error('Unity is busy.')
    busy = true
    try {
      return await run()
    } finally {
      busy = false
    }
  }
  async function invoke(input: unknown, fromRemote = false) {
    if (fromRemote && input === 'activity') {
      if (!state?.edit || Date.now() - lastEdit > 60000) return null
      return { project: '', version: state.version, edit: state.edit }
    }
    return exclusive(async () => {
      if (fromRemote && input === 'choose' && !(await ports.approve('Remote Studio', 'Choose Unity project')))
        return null
      remote = fromRemote
      const reply = await native(input).finally(() => {
        remote = false
      })
      if (!reply) return null
      if (input === 'choose') {
        selected = identity(reply.project)
        state = reply
      }
      update({ ...reply, agent: undefined })
      return fromRemote ? reply : state!
    })
  }
  async function run(input: unknown) {
    return exclusive(async () => {
      const q = GameCommand.parse(input)
      if (!state || q.path !== state.project || identity(q.path) !== selected)
        throw new Error('Select the project in Game Studio.')
      const { project, version } = state
      const operation =
        'actor' in q && q.action !== 'transform'
          ? sceneApproval(q, state.nodes)
          : q.action === 'transform'
            ? `${q.actor} · #${q.id} · local ${q.field} [${q.before}] → [${q.after}] · Undo · Share camera preview with paired Studio devices`
            : q.action === 'test'
              ? 'test ' + q.platform
              : q.action === 'play'
                ? 'play ' + q.mode
                : q.action === 'build'
                  ? 'build ' + q.target + ' → Builds/' + q.target
                  : q.action
      const show = (status: NonNullable<UnityStudioResult['agent']>['status']) =>
        update({ agent: { operation, status } })
      const batch = q.action === 'test' || q.action === 'compile' || q.action === 'build'
      try {
        const binary = batch ? batchEditor(project, version, editor) : undefined
        const pinned = binary ? { path: binary, version } : editor
        const adapter = new UnityAdapter({
          workspace: project,
          editor: pinned,
          onEdit(edit) {
            lastEdit = Date.now()
            update({ edit, image: undefined })
          },
        })
        const registry = new GameRegistry(['unity'])
        registry.register(adapter)
        let seq = 0
        const service = new GameService(registry, {
          engine: 'unity',
          project,
          taskId: randomUUID(),
          nextSequence: () => ++seq,
          async approve() {
            show('waiting')
            if (!(await ports.approve(project, 'CLI · ' + operation, binary))) return false
            if (identity(project) !== selected) throw new Error('Project changed.')
            if (binary) batchEditor(project, version, pinned)
            return true
          },
          emit(event) {
            if (event.status === 'running' && event.seq === 1) show('running')
          },
          onResult(result) {
            switch (result.action) {
              case 'scene': {
                const { id, node } = result.value
                const rest = state?.nodes?.filter((n) => n.id !== id) ?? []
                update({ nodes: node ? [...rest, node] : rest })
                break
              }
              case 'transform':
                update({
                  nodes: state?.nodes?.map((n) =>
                    n.id === result.value.id && q.action === 'transform' ? { ...n, [q.field]: q.after } : n,
                  ),
                })
                break
              case 'detect':
                update({ version: result.value.editorVersion, dimensions: result.value.dimensions })
                break
              case 'status':
                update({ connected: result.value.bridgeConnected, detail: result.value.detail })
                break
              case 'play':
                update({ playing: result.value.playing })
                break
              case 'hierarchy':
                update({ nodes: result.value })
                break
              case 'console':
                update({ logs: result.value })
                break
              case 'shot':
                update({ image: studioImage(result.value.path) })
                break
              case 'test':
                update({ tests: result.value })
                break
              case 'compile':
                update({ compile: result.value, logs: result.value.console })
                break
              case 'build':
                update({ build: result.value, logs: result.value.console })
                break
            }
          },
        })
        const reply = await service.run(q)
        show(!reply ? 'declined' : reply.ok ? 'done' : 'failed')
        return reply
      } catch (error) {
        show('failed')
        throw error
      }
    })
  }
  return { invoke, remote: (action: unknown) => invoke(action, true), run, snapshot: () => state ?? null }
}

function sceneApproval(q: import('@pitter/protocol').UnitySceneCommand, nodes: UnityStudioResult['nodes']) {
  let target = ''
  if (q.action !== 'create') {
    const node = nodes?.find((n) => n.id === q.id)
    if (!node || node.stamp !== q.expected) throw Error('Refresh the hierarchy before editing.')
    target = JSON.stringify(node.name) + ' #' + q.id
  }
  return [
    q.actor,
    q.action,
    target,
    sceneSummary(q),
    'Undo · Share change and camera frames with paired Studio devices',
  ]
    .filter(Boolean)
    .join(' · ')
}
