import { expect, it } from 'vitest'
import * as G from '@pitter/protocol'
import { mockGame } from '../src/game/mock.js'
import { GameRegistry } from '../src/game/registry.js'
it('requires opt-in and validates registration', () => {
  const a = mockGame()
  expect(() => new GameRegistry().register(a)).toThrow(/disabled/)
  const registry = new GameRegistry(['unity'])
  expect(() =>
    registry.register({ ...a, capabilities: { ...a.capabilities, buildTargets: ['Android', 'Android'] } }),
  ).toThrow()
  registry.register(a)
  expect(() => registry.register(a)).toThrow(/Duplicate/)
  expect(registry.get('unity')).toBe(a)
})
it('round trips the in-memory contract', async () => {
  const a = mockGame(),
    p = '/example',
    f = 'Assets/Test.cs'
  G.GameProject.parse(await a.detectProject(p))
  G.GameEngineStatus.parse(await a.status(p))
  G.GameSceneNode.array().parse(await a.readHierarchy(p))
  G.GameAssetDiff.parse(await a.patchAsset(p, f, { before: '', after: 'text' }))
  expect(await a.readAsset(p, f)).toBe('text')
  expect(await a.readAsset('/other', f)).toBe('')
  G.GameCompileResult.parse(await a.compile(p))
  G.GameConsoleEntry.array().parse(await a.console(p))
  for (const mode of G.GameTestPlatform.options) G.GameTestResult.parse(await a.runTests(p, mode))
  expect(await a.setPlayMode?.(p, 'enter')).toBe(true)
  expect(await a.setPlayMode?.(p, 'exit')).toBe(false)
  G.GameScreenshot.parse(await a.captureScreenshot(p))
  G.GameBuildResult.parse(await a.build(p, { target: 'Android', outputPath: 'Builds/Android', development: false }))
  expect((await a.healthCheck(p)).ok).toBe(true)
})
