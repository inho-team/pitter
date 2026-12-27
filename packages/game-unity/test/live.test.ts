import { cpSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { it, expect } from 'vitest'
import { example } from './example.js'
import { UnityAdapter } from '../src/adapter.js'

it.skipIf(process.env.PITTER_UNITY_LIVE_TEST !== '1' || !!process.env.CI)(
  'compiles an isolated empty project with an explicitly selected licensed editor',
  async () => {
    const editor = process.env.PITTER_UNITY_PATH
    const version = process.env.PITTER_UNITY_VERSION
    if (!editor || !version) throw new Error('Set PITTER_UNITY_PATH and PITTER_UNITY_VERSION.')
    const { workspace, path } = example()
    writeFileSync(join(path, 'ProjectSettings/ProjectVersion.txt'), 'm_EditorVersion: ' + version)
    writeFileSync(
      join(path, 'Packages/manifest.json'),
      '{"dependencies":{"com.unity.modules.animation":"1.0.0","com.unity.modules.imageconversion":"1.0.0","com.unity.modules.jsonserialize":"1.0.0"}}',
    )
    cpSync(new URL('../unity/Pitter.EditorBridge/Editor/', import.meta.url), join(path, 'Assets/Editor'), {
      recursive: true,
    })
    const adapter = new UnityAdapter({ workspace, editor: { path: editor, version } })
    const result = await adapter.compile(path)
    expect(
      result.ok,
      result.console
        .filter((e) => e.level === 'error')
        .map((e) => e.message)
        .slice(-12)
        .join('\n'),
    ).toBe(true)
  },
  190000,
)
