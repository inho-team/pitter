import { mkdtempSync, mkdirSync, copyFileSync, chmodSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { UnityAdapter } from '../src/adapter.js'
export function example(kind = '2d') {
  const workspace = realpathSync(mkdtempSync(join(tmpdir(), 'pitter-game-')))
  const path = join(workspace, 'Example')
  for (const dir of ['ProjectSettings', 'Packages', 'Assets']) mkdirSync(join(path, dir), { recursive: true })
  const version = '2022.3.1f1'
  writeFileSync(join(path, 'ProjectSettings/ProjectVersion.txt'), 'm_EditorVersion: ' + version)
  writeFileSync(
    join(path, 'Packages/manifest.json'),
    JSON.stringify({ dependencies: { ['com.unity.feature.' + kind]: '1' } }),
  )
  const win = process.platform === 'win32'
  const editor = { path: join(workspace, win ? 'Editor/fake-unity.mjs' : 'MacOS/Unity'), version }
  const playback = join(workspace, win ? 'Editor/Data/PlaybackEngines' : 'PlaybackEngines')
  mkdirSync(dirname(editor.path))
  mkdirSync(join(playback, 'WebGLSupport'), { recursive: true })
  copyFileSync(new URL('./fake-unity.mjs', import.meta.url), editor.path)
  chmodSync(editor.path, 0o700)
  const settings = { workspace, editor }
  return { settings, path, workspace, playback, a: new UnityAdapter(settings) }
}
