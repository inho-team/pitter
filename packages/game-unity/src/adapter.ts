import * as bridge from './bridge-client.js'
import * as z from 'zod'
import { randomUUID } from 'node:crypto'
import { mkdirSync, writeFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import * as G from '@pitter/protocol'
import { detect } from './detect.js'
import { locate, cliTarget, type Editor } from './editor-locator.js'
import { asset, read, directory } from './paths.js'
import { execute, locked } from './cli-runner.js'
import { parseLog } from './log-parser.js'
import { report } from './test-report.js'

export const VERIFIED_UNITY: string[] = ['6000.3.31f1']
export type UnitySettings = {
  workspace: string
  onEdit?: (edit: G.UnityEdit) => void
  editor?: Editor
  compileMs?: number
  testMs?: number
  buildMs?: number
}
const method = (name: string) => ['-quit', '-logFile', '-', '-executeMethod', 'Pitter.EditorBridge.BatchEntry.' + name]
export class UnityAdapter {
  readonly id = 'unity'
  readonly capabilities = {
    supports2D: true,
    supports3D: true,
    supportsPlayMode: true,
    supportsBatchBuild: true,
    buildTargets: G.BuildTarget.options,
    supportsLiveBridge: true,
  }
  private readonly logs = new Map<string, G.GameConsoleEntry[]>()
  constructor(protected readonly settings: UnitySettings) {}
  async detectProject(path: string) {
    return detect(this.settings.workspace, path)
  }
  async status(path: string) {
    const p = await this.detectProject(path)
    return { ...locate(p.editorVersion, this.settings.editor), bridgeConnected: await bridge.connected(p.path) }
  }
  private async batch(path: string) {
    const p = await this.detectProject(path)
    const status = locate(p.editorVersion, this.settings.editor)
    if (!status.editorPath) throw new Error(status.detail)
    return { root: p.path, editor: status.editorPath, targets: status.availableTargets }
  }
  async healthCheck(path: string) {
    const status = await this.status(path)
    return { ok: status.found, detail: status.detail, checkedAt: Date.now() }
  }
  async compile(path: string) {
    const { root, editor } = await this.batch(path)
    return locked(root, async () => {
      const r = await execute(
        editor,
        root,
        ['-nographics', ...method('CompileCheck')],
        this.settings.compileMs ?? 180000,
      )
      const log = parseLog(r.log)
      this.logs.set(root, log.console)
      return G.GameCompileResult.parse({ ...log, ok: r.code === 0 && !log.errors, durationMs: r.durationMs })
    })
  }
  async console(path: string, since = 0) {
    const p = await this.detectProject(path)
    if (await bridge.connected(p.path)) return bridge.liveLog(p.path, since)
    return (this.logs.get(p.path) ?? []).filter((e) => e.at >= since)
  }
  async runTests(path: string, platform: G.GameTestPlatform, filter?: string) {
    G.GameTestPlatform.parse(platform)
    if (filter !== undefined && !/^[\w.][\w. ;,()]{0,511}$/.test(filter)) throw new Error('Unsafe test filter.')
    const { root, editor } = await this.batch(path)
    return locked(root, async (dir) => {
      const file = join(dir, 'results.xml')
      const log = join(dir, 'editor.log')
      const args = [
        '-runTests',
        '-testPlatform',
        platform,
        '-testResults',
        file,
        '-logFile',
        log,
        ...(filter ? ['-testFilter', filter] : []),
      ]
      const r = await execute(editor, root, args, this.settings.testMs ?? 600000)
      this.logs.set(root, parseLog(existsSync(log) ? read(dir, 'editor.log', 8388608) : r.log).console)
      const result = report(read(dir, 'results.xml', 8388608), platform, file, r.durationMs)
      if (r.code !== 0 && !result.failed) throw new Error('Unity test runner failed.')
      return result
    })
  }
  async build(path: string, input: G.GameBuildRequest) {
    const request = G.GameBuildRequest.parse(input)
    const { target, outputPath } = request
    if (outputPath !== 'Builds/' + target) throw new Error('Unexpected build destination.')
    const { root, editor, targets } = await this.batch(path)
    if (!targets.includes(target)) throw new Error('Install ' + target + ' support in Unity Hub.')
    for (const scene of request.scenes ?? []) asset(root, scene, true)
    return locked(root, async (dir) => {
      mkdirSync(join(directory(root, 'Builds'), target))
      const file = join(dir, 'request.json')
      writeFileSync(file, JSON.stringify(request), { flag: 'wx', mode: 0o600 })
      const r = await execute(
        editor,
        root,
        [...method('Build'), '-buildTarget', cliTarget[target], '-pitterBuildRequest', file],
        this.settings.buildMs ?? 1800000,
      )
      const log = parseLog(r.log)
      this.logs.set(root, log.console)
      const result = existsSync(join(dir, 'result.json')) ? JSON.parse(read(dir, 'result.json')) : null
      return G.GameBuildResult.parse({
        target,
        outputPath,
        ok: r.code === 0 && result?.ok === true && result.target === target,
        bytes: result?.bytes,
        durationMs: r.durationMs,
        console: log.console,
      })
    })
  }
  async readAsset(path: string, file: string) {
    const p = await this.detectProject(path)
    asset(p.path, file)
    if (await bridge.connected(p.path))
      return (await bridge.request(p.path, 'asset.read', { file }, z.object({ text: z.string().max(262144) }))).text
    return read(p.path, file, 262144)
  }
  async readHierarchy(path: string, scene?: string) {
    const p = await this.detectProject(path)
    if (scene !== undefined) asset(p.path, scene, true)
    return (
      await bridge.request(p.path, 'hierarchy.read', { scene }, z.object({ nodes: G.GameSceneNode.array().max(10000) }))
    ).nodes
  }
  async editScene(input: G.UnitySceneCommand) {
    const q = G.UnitySceneCommand.parse(input)
    const { path, actor, action, ...args } = q
    const p = await this.detectProject(path)
    const serial = randomUUID()
    const send = (command: string) =>
      bridge.request(
        p.path,
        command,
        {
          ...args,
          actor,
          field: action,
          revision: serial,
          remove: action === 'animation' && q.to === null,
        },
        z.object({ frame: G.UnityFrame, id: z.int(), nodes: G.GameSceneNode.array().max(1) }),
      )
    const preview = await send('scene.preview')
    const edit = { actor, field: action, summary: G.sceneSummary(q), serial, id: preview.id, ...preview.frame }
    this.settings.onEdit?.({ ...edit, phase: 'preview' })
    try {
      await new Promise((resolve) => setTimeout(resolve, 1800))
      const result = await send('scene.apply')
      const node = result.nodes[0]
      if (
        !result.id ||
        (action !== 'create' && result.id !== q.id) ||
        (action === 'delete' ? node : node?.id !== result.id)
      )
        throw Error('Unexpected scene response.')
      this.settings.onEdit?.({ ...edit, id: result.id, ...result.frame, original: preview.frame, phase: 'applied' })
      return node ? { id: result.id, node } : { id: result.id }
    } catch (e) {
      this.settings.onEdit?.({ ...edit, phase: 'failed' })
      throw e
    }
  }
  async transform(input: G.UnityTransform) {
    const q = G.UnityTransform.parse(input)
    const { path, action: _action, ...edit } = q
    const p = await this.detectProject(path)
    const serial = randomUUID()
    const send = async (command: string) =>
      (
        await bridge.request(
          p.path,
          command,
          { id: q.id, field: q.field, actor: q.actor, from: q.before, to: q.after, revision: serial },
          z.object({ frame: G.UnityFrame }),
        )
      ).frame
    const frame = await send('transform.preview')
    this.settings.onEdit?.({ ...edit, ...frame, serial, phase: 'preview' })
    try {
      await new Promise((resolve) => setTimeout(resolve, 1800))
      const result = await send('transform.apply')
      this.settings.onEdit?.({ ...edit, ...result, original: frame, serial, phase: 'applied' })
      return { id: q.id, field: q.field, value: q.after }
    } catch (e) {
      this.settings.onEdit?.({ ...edit, ...frame, serial, phase: 'failed' })
      throw e
    }
  }
  async patchAsset(path: string, file: string, input: G.GameAssetPatch) {
    const p = await this.detectProject(path)
    asset(p.path, file)
    const patch = G.GameAssetPatch.parse(input)
    if (read(p.path, file, 262144) !== patch.before || Buffer.byteLength(patch.after) > 262144)
      throw new Error('Asset changed or too large.')
    const revision = randomUUID()
    const { diff } = await bridge.request(
      p.path,
      'asset.patch',
      { file, ...patch, revision },
      z.object({ diff: G.GameAssetDiff }),
    )
    if (diff.path !== file || diff.changed !== (patch.before !== patch.after))
      throw new Error('Unexpected patch response.')
    if (diff.changed && /\.(cs|asmdef)$/.test(file)) await bridge.awaitCompile(p.path, revision)
    return diff
  }
  async setPlayMode(path: string, mode: 'enter' | 'exit') {
    return bridge.play((await this.detectProject(path)).path, mode)
  }
  async captureScreenshot(path: string, options: { camera?: string; width?: number; height?: number } = {}) {
    return bridge.shot((await this.detectProject(path)).path, options)
  }
}
