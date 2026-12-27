import { cpSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { example } from './example.js'
import { UnityAdapter } from '../src/adapter.js'

export const live = process.env.PITTER_UNITY_LIVE_TEST === '1' && !process.env.CI

export function liveProject(dependencies: Record<string, string> = {}) {
  const editor = process.env.PITTER_UNITY_PATH
  const version = process.env.PITTER_UNITY_VERSION
  if (!editor || !version) throw new Error('Set PITTER_UNITY_PATH and PITTER_UNITY_VERSION.')
  const { workspace, path } = example()
  writeFileSync(join(path, 'ProjectSettings/ProjectVersion.txt'), 'm_EditorVersion: ' + version)
  writeFileSync(join(path, 'Packages/manifest.json'), JSON.stringify({ dependencies }))
  cpSync(new URL('../unity/Pitter.EditorBridge/Editor/', import.meta.url), join(path, 'Assets/Editor'), {
    recursive: true,
  })
  const a = new UnityAdapter({ workspace, editor: { path: editor, version } })
  return { workspace, path, editor, a }
}
