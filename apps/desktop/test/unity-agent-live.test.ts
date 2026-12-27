import { it, expect } from 'vitest'
import { liveProbe, runnerProbe } from '../../../packages/game-unity/test/studio-probe.js'
import { unityController } from '../src/unity-agent.js'

const agent: NonNullable<Parameters<typeof liveProbe>[0]> = (path, editor) => {
  let preview = ''
  const controller = unityController(
    {
      choose: async () => path,
      approve: async (project) => project === path,
      changed() {
        const edit = controller.snapshot()?.edit
        if (edit?.phase === 'preview') preview = edit.jpeg
      },
    },
    editor,
  )
  return async (action) => {
    if (action === 'choose') return controller.invoke(action)
    const command =
      action === 'enter' || action === 'exit'
        ? { action: 'play', mode: action }
        : action === 'EditMode' || action === 'PlayMode'
          ? { action: 'test', platform: action }
          : { action }
    const reply = await controller.run({ path, ...command })
    expect(reply?.ok).toBe(true)
    expect(controller.snapshot()?.agent?.status).toBe('done')
    if (action === 'hierarchy') {
      const block = controller.snapshot()?.nodes?.find((n) => n.name === 'Studio Block')
      const move = {
        path,
        action: 'transform',
        id: block?.id,
        actor: 'Layout',
        field: 'position',
        before: [0, 0, 0],
        after: [1, 0, 0],
      }
      expect(await controller.run(move)).toMatchObject({ ok: true })
      const feed = await controller.remote('activity')
      expect(feed).toMatchObject({ project: '', edit: { phase: 'applied', name: 'Studio Block' } })
      expect(preview.length).toBeGreaterThan(500)
      expect(feed?.edit?.jpeg).not.toEqual(preview)
      await expect(controller.run(move)).rejects.toThrow()
      await editScene(controller, path)
      await controller.run({ path, action: 'hierarchy' })
      expect(controller.snapshot()?.nodes?.find((n) => n.id === block?.id)?.position).toEqual([1, 0, 0])
    }
    return controller.snapshot()
  }
}

const probe = it.skipIf(process.env.PITTER_UNITY_AGENT_TEST !== '1' || !!process.env.CI)
probe('drives a real editor through GameService and reflects results in Studio', () => liveProbe(agent), 360000)
probe('runs Edit Mode and Play Mode tests through GameService', () => runnerProbe(agent), 1250000)

async function editScene(controller: ReturnType<typeof unityController>, path: string) {
  const base = { path, actor: 'Artist' }
  const create = { ...base, action: 'create', shape: 'Sphere', objectName: 'Test Sphere', to: [-1, 0, 0] }
  expect(await controller.run(create)).toMatchObject({ ok: true })
  const object = () => controller.snapshot()?.nodes?.find((n) => n.name === 'Test Sphere')
  const ref = () => ({ ...base, id: object()?.id, expected: object()?.stamp })
  const stale = ref()
  expect(stale.id).toBeTruthy()
  expect(await controller.run({ ...ref(), action: 'material', color: '#33AAFF', finish: [0.25, 0.75] })).toMatchObject({
    ok: true,
  })
  expect(object()?.finish).toEqual([0.25, 0.75])
  expect(object()?.tint).toBe('#33AAFF')
  await expect(controller.run({ ...stale, action: 'delete' })).rejects.toThrow()
  const key = { action: 'animation', track: 'position', time: 1 }
  expect(await controller.run({ ...ref(), ...key, to: [0, 1, 0] })).toMatchObject({ ok: true })
  expect(object()?.keys).toContain('m_LocalPosition.y @ 1s = 1')
  const animated = controller.snapshot()?.edit
  expect(animated?.jpeg).not.toEqual(animated?.original?.jpeg)
  expect(object()?.position).toEqual([-1, 0, 0])
  expect(await controller.run({ ...ref(), ...key, to: [0, 2, 0] })).toMatchObject({ ok: true })
  expect(object()?.keys).toContain('m_LocalPosition.y @ 1s = 2')
  expect(await controller.run({ ...ref(), ...key, to: null })).toMatchObject({ ok: true })
  expect(object()?.keys).not.toContain('m_LocalPosition.y @ 1s = 2')
  expect(await controller.run({ ...ref(), action: 'delete' })).toMatchObject({ ok: true })
  expect(object()).toBeUndefined()
  await expect(controller.run({ ...stale, action: 'delete' })).rejects.toThrow()
}
