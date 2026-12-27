import { expect, it } from 'vitest'
import { GameEngineCapabilities, GameCompileResult, GameBuildRequest, GameConsoleEntry } from '../src/index.js'
it('rejects capabilities without dimensions and duplicate targets', () => {
  const caps = {
    supports2D: false,
    supports3D: false,
    supportsPlayMode: true,
    supportsBatchBuild: true,
    buildTargets: ['Android'],
  }
  expect(GameEngineCapabilities.safeParse(caps).success).toBe(false)
  expect(
    GameEngineCapabilities.safeParse({ ...caps, supports3D: true, buildTargets: ['Android', 'Android'] }).success,
  ).toBe(false)
})
it('bounds diagnostics and refuses approval fields', () => {
  const entry = { level: 'log', message: 'a'.repeat(4000), at: 0 }
  expect(GameConsoleEntry.parse(entry)).toEqual(entry)
  expect(GameConsoleEntry.safeParse({ ...entry, message: entry.message + 'a' }).success).toBe(false)
  const result = { ok: true, errors: 0, warnings: 0, durationMs: 0, console: Array(500).fill(entry) }
  expect(GameCompileResult.safeParse(result).success).toBe(true)
  expect(GameCompileResult.safeParse({ ...result, console: [...result.console, entry] }).success).toBe(false)
  expect(GameBuildRequest.safeParse({ target: 'Android', outputPath: 'Builds/Android', approved: true }).success).toBe(
    false,
  )
})
