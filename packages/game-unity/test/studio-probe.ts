import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { copyFileSync, cpSync, existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { expect } from 'vitest'
import { example } from './example.js'
import { unityStudio } from '../src/studio.js'
import type { UnityStudioBridge } from '@pitter/protocol'

type Setup = (path: string, editor: { path: string; version: string }) => UnityStudioBridge
const native: Setup = (path, editor) =>
  unityStudio({ choose: async () => path, approve: async (project) => project === path }, editor)

export async function liveProbe(setup: Setup = native) {
  const editor = process.env.PITTER_UNITY_PATH
  const version = process.env.PITTER_UNITY_VERSION
  if (!editor || !version) throw new Error('Select a licensed Unity editor and version.')
  const { path } = example('3d')
  writeFileSync(join(path, 'ProjectSettings/ProjectVersion.txt'), 'm_EditorVersion: ' + version + '\n')
  writeFileSync(
    join(path, 'Packages/manifest.json'),
    JSON.stringify({
      dependencies: {
        'com.unity.modules.imageconversion': '1.0.0',
        'com.unity.modules.jsonserialize': '1.0.0',
        'com.unity.modules.physics': '1.0.0',
        'com.unity.modules.animation': '1.0.0',
      },
    }),
  )
  cpSync(new URL('../unity/Pitter.EditorBridge/Editor/', import.meta.url), join(path, 'Assets/Editor'), {
    recursive: true,
  })
  copyFileSync(new URL('StudioProbe.cs', import.meta.url), join(path, 'Assets/Editor/StudioProbe.cs'))
  console.log('Studio probe project:', path)
  const run = setup(path, { path: editor, version })
  await run('choose')
  const log = join(path, 'studio-editor.log')
  console.log('Studio probe log:', log)
  const child = spawn(editor, ['-projectPath', path, '-logFile', log, '-executeMethod', 'StudioProbe.Open'], {
    stdio: 'ignore',
  })
  const closed = once(child, 'close')
  const descriptor = join(path, 'Library/Pitter/bridge.json')
  const deadline = Date.now() + 180000
  try {
    while (!existsSync(descriptor) && Date.now() < deadline && child.exitCode === null) await delay(500)
    expect(existsSync(descriptor)).toBe(true)
    expect(await run('status')).toMatchObject({ connected: true })
    expect((await run('hierarchy'))?.nodes?.map((n) => n.name)).toContain('Studio Block')
    expect(await run('enter')).toMatchObject({ playing: true })
    const shot = await run('shot')
    expect(shot?.image?.startsWith('data:image/png;base64,iVBOR')).toBe(true)
    expect((await run('console'))?.logs).toBeDefined()
    expect(await run('exit')).toMatchObject({ playing: false })
  } finally {
    writeFileSync(join(path, 'probe.done'), '')
  }
  expect((await closed)[0]).toBe(0)
  expect(existsSync(descriptor)).toBe(false)
}

export async function runnerProbe(setup: Setup = native) {
  const editor = process.env.PITTER_UNITY_PATH
  const version = process.env.PITTER_UNITY_VERSION
  if (!editor || !version) throw new Error('Select a licensed Unity 6 editor.')
  const { path } = example('3d')
  writeFileSync(join(path, 'ProjectSettings/ProjectVersion.txt'), 'm_EditorVersion: ' + version + '\n')
  writeFileSync(
    join(path, 'Packages/manifest.json'),
    JSON.stringify({ dependencies: { 'com.unity.test-framework': '1.6.0' } }),
  )
  const modes = ['EditMode', 'PlayMode'] as const
  for (const mode of modes) {
    const dir = join(path, 'Assets', mode)
    mkdirSync(dir)
    writeFileSync(
      join(dir, mode + '.asmdef'),
      JSON.stringify({
        name: 'Studio.' + mode,
        optionalUnityReferences: ['TestAssemblies'],
        includePlatforms: mode === 'EditMode' ? ['Editor'] : [],
      }),
    )
    writeFileSync(
      join(dir, 'CheckState.cs'),
      'using NUnit.Framework; using UnityEngine; public class Check' +
        mode +
        ' { [Test] public void VerifyMode(){Assert.AreEqual(' +
        (mode === 'PlayMode') +
        ', Application.isPlaying);} }',
    )
  }
  console.log('Studio probe project:', path)
  const run = setup(path, { path: editor, version })
  await run('choose')
  for (const mode of modes) {
    const result = await run(mode)
    expect(result?.tests).toMatchObject({ platform: mode, passed: 1, failed: 0, skipped: 0 })
  }
}
