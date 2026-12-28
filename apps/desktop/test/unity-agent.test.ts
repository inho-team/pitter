import { expect, it, vi } from 'vitest'
import { existsSync, renameSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { example } from '../../../packages/game-unity/test/example.js'
import { unityController } from '../src/unity-agent.js'

it('pins native selection, keeps approval single-use and mirrors actual failures in Studio', async () => {
  const { path, settings } = example()
  const approve = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true).mockResolvedValueOnce(false)
  const changed = vi.fn()
  const game = unityController({ choose: async () => path, approve, changed }, settings.editor)
  const q = { path, action: 'test', platform: 'EditMode' }
  await expect(game.run(q)).rejects.toThrow()
  await game.invoke('choose')
  await expect(game.run({ ...q, path: '/other' })).rejects.toThrow()
  await expect(game.run({ ...q, approved: true })).rejects.toThrow()
  expect(approve).not.toHaveBeenCalled()
  const denied = game.run(q)
  await expect(game.invoke('choose')).rejects.toThrow(/busy/)
  expect(await denied).toBeNull()
  expect(game.snapshot()?.agent?.status).toBe('declined')
  expect(existsSync(join(path, 'argv.json'))).toBe(false)
  expect(await game.run(q)).toMatchObject({ ok: false, data: expect.stringContaining('Game.Move') })
  expect(game.snapshot()).toMatchObject({
    agent: { operation: 'test EditMode', status: 'failed' },
    tests: { failed: 1, passed: 1 },
  })
  expect(await game.run({ path, action: 'build', target: 'WebGL' })).toBeNull()
  expect(approve.mock.calls).toEqual([
    [path, 'CLI · test EditMode', settings.editor.path],
    [path, 'CLI · test EditMode', settings.editor.path],
    [path, 'CLI · build WebGL → Builds/WebGL', settings.editor.path],
  ])
  expect(changed).toHaveBeenCalled()
})

it('refuses a replacement directory at the same path during approval', async () => {
  const { path, settings } = example()
  const game = unityController(
    {
      choose: async () => path,
      async approve() {
        renameSync(path, path + '-original')
        mkdirSync(path)
        return true
      },
      changed() {},
    },
    settings.editor,
  )
  await game.invoke('choose')
  await expect(game.run({ path, action: 'detect' })).rejects.toThrow()
  await expect(game.run({ path, action: 'status' })).rejects.toThrow(/Select the project/)
  expect(game.snapshot()?.agent?.status).toBe('failed')
})

it('requires desktop approval for remote selection and returns only the requested result', async () => {
  const { path, settings } = example()
  const approve = vi.fn().mockResolvedValueOnce(false).mockResolvedValue(true)
  const choose = vi.fn(async () => path)
  const game = unityController({ choose, approve, changed: vi.fn() }, settings.editor)
  expect(await game.remote('choose')).toBeNull()
  expect(choose).not.toHaveBeenCalled()
  expect(await game.remote('choose')).toMatchObject({ project: path })
  await game.invoke('EditMode')
  expect(game.snapshot()?.tests).toBeDefined()
  const status = await game.remote('status')
  expect(status).toHaveProperty('connected')
  expect(status).not.toHaveProperty('tests')
  expect(approve).toHaveBeenLastCalledWith(path, 'Remote Studio · status', undefined)
})
