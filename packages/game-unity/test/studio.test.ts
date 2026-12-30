import './fake-launch.js'
import { expect, it, vi } from 'vitest'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { unityStudio } from '../src/studio.js'
import { example } from './example.js'

it('binds to the native selection, refuses arbitrary input and requests approval for every test', async () => {
  const { path, settings } = example()
  const approve = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true).mockResolvedValueOnce(false)
  const run = unityStudio({ choose: async () => path, approve }, settings.editor)
  expect(await run('enter')).toBeNull()
  await expect(run({ action: 'PlayMode', path })).rejects.toThrow()
  expect(await run('choose')).toMatchObject({ project: path })
  expect(await run('PlayMode')).toBeNull()
  expect(existsSync(join(path, 'argv.json'))).toBe(false)
  expect(await run('PlayMode')).toMatchObject({ tests: { platform: 'PlayMode', passed: 1, failed: 1 } })
  expect(await run('PlayMode')).toBeNull()
  expect(approve).toHaveBeenCalledTimes(3)
  expect(approve).toHaveBeenCalledWith(path, 'PlayMode', settings.editor.path)
})
