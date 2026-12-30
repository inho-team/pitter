import './fake-launch.js'
import { existsSync, readFileSync, writeFileSync, symlinkSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { UnityAdapter } from '../src/adapter.js'
import { parseLog } from '../src/log-parser.js'
import { example } from './example.js'
import { report } from '../src/test-report.js'
const build = { target: 'WebGL', outputPath: 'Builds/WebGL', development: false } as const
const args = (path: string) => JSON.parse(readFileSync(join(path, 'argv.json'), 'utf8'))
it.each(['2d', '3d'])('runs the same local batch operations for %s', async (kind) => {
  const { a, path } = example(kind)
  expect((await a.detectProject(path)).dimensions).toEqual([kind])
  expect((await a.status(path)).availableTargets).toEqual(['WebGL'])
  expect(await a.compile(path)).toMatchObject({ ok: true, warnings: 1 })
  expect(args(path)).toEqual([
    '-batchmode',
    '-projectPath',
    path,
    '-nographics',
    '-quit',
    '-logFile',
    '-',
    '-executeMethod',
    'Pitter.EditorBridge.BatchEntry.CompileCheck',
  ])
  writeFileSync(join(path, 'fail'), '')
  const failed = await a.compile(path)
  expect(failed).toMatchObject({ ok: false, errors: 1 })
  // The diagnostic and the secret arrive on separate pipes, so either can arrive first.
  expect(failed.console).toHaveLength(2)
  expect(failed.console).toContainEqual(expect.objectContaining({ level: 'error', file: 'Assets/Test.cs', line: 12 }))
  expect(failed.console).toContainEqual(expect.objectContaining({ level: 'log', message: '[redacted]' }))
  for (const platform of ['EditMode', 'PlayMode'] as const) {
    expect(await a.runTests(path, platform)).toMatchObject({
      platform,
      failed: 1,
      passed: 1,
      failures: [{ name: 'Game.Move', message: 'Expected <true>' }],
    })
    expect(args(path)).not.toContain('-quit')
    expect(args(path)).not.toContain('-nographics')
    expect(args(path)).toContain(platform)
  }
  expect(await a.build(path, build)).toMatchObject({ ok: false })
  await expect(a.build(path, build)).rejects.toThrow(/EEXIST/)
})
it('limits output to a fresh installed target and rejects arbitrary scene arguments', async () => {
  const { a, path } = example()
  await expect(a.build(path, { ...build, target: 'Android', outputPath: 'Builds/Android' })).rejects.toThrow(
    /Install Android/,
  )
  await expect(a.build(path, { ...build, outputPath: 'Assets' })).rejects.toThrow()
  await expect(a.build(path, { ...build, scenes: ['Assets/../test.unity'] })).rejects.toThrow()
  expect(existsSync(join(path, 'Builds'))).toBe(false)
  expect(await a.build(path, build)).toMatchObject({ ok: true, bytes: 42 })
  expect(args(path)).toContain('webgl')
})
it('blocks path escapes and linked or protected files before launch', async () => {
  const { a, path, workspace } = example()
  await expect(a.detectProject(workspace + '/../other')).rejects.toThrow()
  await expect(a.detectProject('/')).rejects.toThrow()
  await expect(a.readAsset(path, 'ProjectSettings/ProjectVersion.txt')).rejects.toThrow()
  const type = process.platform === 'win32' ? 'junction' : 'dir'
  symlinkSync(workspace, join(path, 'Assets/linked'), type)
  await expect(a.readAsset(path, 'Assets/linked/Example/ProjectSettings/ProjectVersion.txt')).rejects.toThrow()
  symlinkSync(workspace, join(path, 'Builds'), type)
  await expect(a.build(path, build)).rejects.toThrow()
  expect(existsSync(join(path, 'argv.json'))).toBe(false)
})
it('refuses concurrent processes and releases the lock after timeout', async () => {
  const { path, settings } = example()
  writeFileSync(join(path, 'hang'), '')
  const a = new UnityAdapter({ ...settings, compileMs: 250 })
  const first = a.compile(path)
  await expect(a.compile(path)).rejects.toThrow(/EEXIST/)
  await expect(first).rejects.toThrow(/timed out/)
  expect(existsSync(join(path, '.pitter-unity.lock'))).toBe(false)
})
it('reports mixed dimensions, missing versions and the five installed targets', async () => {
  const { a, settings, path, playback } = example()
  writeFileSync(join(path, 'ProjectSettings/GraphicsSettings.asset'), 'm_CustomRenderPipeline: {fileID: 42}')
  expect((await a.detectProject(path)).dimensions).toEqual(['2d', '3d'])
  for (const name of ['AndroidPlayer', 'iOSSupport', 'MacStandaloneSupport', 'WindowsStandaloneSupport'])
    mkdirSync(join(playback, name))
  expect((await a.status(path)).availableTargets).toHaveLength(5)
  expect(
    await new UnityAdapter({ ...settings, editor: { ...settings.editor, version: 'invalid' } }).status(path),
  ).toMatchObject({ found: false, availableTargets: [] })
})
it('bounds logs and rejects malformed reports', () => {
  expect(parseLog('x\n'.repeat(600)).console).toHaveLength(500)
  expect(parseLog('x'.repeat(5000)).console[0]?.message).toHaveLength(4000)
  expect(() => report('<!DOCTYPE test-run><test-run/>', 'EditMode', 'out.xml', 0)).toThrow()
})

it('sends only documented CLI names and does not reuse an occupied output', async () => {
  const { a, path, playback } = example()
  for (const [target, folder, flag] of [
    ['StandaloneWindows64', 'WindowsStandaloneSupport', 'win64'],
    ['StandaloneOSXUniversal', 'MacStandaloneSupport', 'osxuniversal'],
    ['Android', 'AndroidPlayer', 'android'],
    ['iOS', 'iOSSupport', 'ios'],
  ] as const) {
    mkdirSync(join(playback, folder))
    const request = { target, outputPath: 'Builds/' + target, development: false }
    expect(await a.build(path, request)).toMatchObject({ target, ok: true })
    const argv = args(path)
    expect(argv[argv.indexOf('-buildTarget') + 1]).toBe(flag)
    const existing = join(path, request.outputPath, 'keep.txt')
    writeFileSync(existing, 'keep')
    await expect(a.build(path, request)).rejects.toThrow(/EEXIST/)
    expect(readFileSync(existing, 'utf8')).toBe('keep')
  }
})

it('rejects mismatched editor versions and invalid markers before creating an output', async () => {
  const { a, path, settings } = example()
  const other = new UnityAdapter({ ...settings, editor: { ...settings.editor, version: '2022.3.2f1' } })
  await expect(other.build(path, build)).rejects.toThrow(/Install Unity/)
  writeFileSync(join(path, 'ProjectSettings/ProjectVersion.txt'), 'm_EditorVersion: ../bad')
  await expect(a.compile(path)).rejects.toThrow()
  expect(existsSync(join(path, 'argv.json'))).toBe(false)
  expect(existsSync(join(path, 'Builds'))).toBe(false)
})

it('keeps the Unity 6 license refresh diagnostic separate from compiler failures', () => {
  const refresh = '[Licensing::Module] Error: Access token is unavailable; failed to update'
  expect(parseLog(refresh)).toMatchObject({ errors: 0, warnings: 1 })
  expect(parseLog(refresh + '\nAssets/Camera.cs(3,7): error CS1002: ; expected')).toMatchObject({
    errors: 1,
    warnings: 1,
  })
  expect(parseLog('[Licensing::Module] Error: License is not active')).toMatchObject({ errors: 1 })
})

it('distinguishes the 2D URP template from explicit hybrid projects', async () => {
  const { a, path } = example()
  writeFileSync(join(path, 'ProjectSettings/EditorSettings.asset'), '  m_DefaultBehaviorMode: 1\n')
  writeFileSync(join(path, 'ProjectSettings/GraphicsSettings.asset'), 'm_CustomRenderPipeline: {fileID: 42}')
  const dependencies = { 'com.unity.2d.sprite': '1.0.0', 'com.unity.render-pipelines.universal': '17.0.3' }
  const manifest = join(path, 'Packages/manifest.json')
  writeFileSync(manifest, JSON.stringify({ dependencies }))
  expect((await a.detectProject(path)).dimensions).toEqual(['2d'])
  writeFileSync(manifest, JSON.stringify({ dependencies: { ...dependencies, 'com.unity.feature.3d': '1' } }))
  expect((await a.detectProject(path)).dimensions).toEqual(['2d', '3d'])
})

it('keeps a licensing refresh diagnostic separate from compiler errors', () => {
  const diagnostic = '[Licensing::Module] Error: Access token is unavailable; failed to update'
  expect(parseLog(diagnostic)).toMatchObject({ errors: 0, warnings: 1 })
  expect(parseLog(diagnostic + '\nAssets/Bad.cs(1,1): error CS1001: Identifier expected')).toMatchObject({ errors: 1 })
})

it('does not count incidental network diagnostics or normal prose as compile errors', () => {
  expect(parseLog('Curl error 42: Callback aborted\n0 failed tests\nNo error detected')).toMatchObject({ errors: 0 })
  expect(parseLog('Error: command failed\nSystem.InvalidOperationException: invalid')).toMatchObject({ errors: 2 })
})

it('does not advertise a file named like a playback support directory', async () => {
  const { a, playback, path } = example()
  writeFileSync(join(playback, 'AndroidPlayer'), '')
  expect((await a.status(path)).availableTargets).toEqual(['WebGL'])
  await expect(a.build(path, { ...build, target: 'Android', outputPath: 'Builds/Android' })).rejects.toThrow(
    /Install Android/,
  )
  expect(existsSync(join(path, 'Builds'))).toBe(false)
})

it('keeps compiler errors without source coordinates visible', () => {
  const diagnostics = [
    'csc : error CS0006: Metadata file could not be found',
    'Scripts have compiler errors.',
    "Shader error in 'Fixture': undeclared identifier",
  ]
  expect(parseLog(diagnostics.join('\n')).errors).toBe(diagnostics.length)
})
