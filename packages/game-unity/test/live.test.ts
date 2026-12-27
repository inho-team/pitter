import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { it, expect } from 'vitest'
import { live, liveProject } from './live-project.js'

it.skipIf(!live)(
  'compiles an isolated empty project with an explicitly selected licensed editor',
  async () => {
    const { a, path } = liveProject({
      'com.unity.modules.animation': '1.0.0',
      'com.unity.modules.imageconversion': '1.0.0',
      'com.unity.modules.jsonserialize': '1.0.0',
    })
    expect((await a.compile(path)).ok).toBe(true)
    writeFileSync(join(path, 'Assets/Broken.cs'), 'public class Broken { public int ; }')
    const result = await a.compile(path)
    expect(result.ok).toBe(false)
    expect(result.console).toContainEqual(
      expect.objectContaining({ level: 'error', file: 'Assets/Broken.cs', line: 1 }),
    )
  },
  380000,
)
