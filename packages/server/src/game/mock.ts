import { BuildTarget, GameProject, GameBuildRequest } from '@pitter/protocol'
import type { GameEngineAdapter } from './adapter.js'
export function mockGame(): GameEngineAdapter {
  const assets = new Map<string, string>()
  const targets = BuildTarget.options
  let playing = false
  return {
    id: 'unity',
    capabilities: {
      supports2D: true,
      supports3D: true,
      supportsPlayMode: true,
      supportsBatchBuild: true,
      buildTargets: targets,
      supportsLiveBridge: true,
    },
    async detectProject(path) {
      return GameProject.parse({ path, id: 'mock', engine: 'unity', editorVersion: 'mock', dimensions: ['2d', '3d'] })
    },
    async status() {
      return { found: true, bridgeConnected: true, availableTargets: targets }
    },
    async readHierarchy() {
      return [{ id: 1, parent: 0, name: 'Camera', components: ['Camera'] }]
    },
    async readAsset(path, asset) {
      return assets.get(JSON.stringify([path, asset])) ?? ''
    },
    async patchAsset(path, asset, { before, after }) {
      if ((await this.readAsset(path, asset)) !== before) throw new Error('Asset changed.')
      assets.set(JSON.stringify([path, asset]), after)
      return { path: asset, changed: before !== after }
    },
    async compile() {
      return { ok: true, errors: 0, warnings: 0, durationMs: 0, console: [] }
    },
    async console() {
      return []
    },
    async runTests(_, platform) {
      return { platform, passed: 1, failed: 0, skipped: 0, durationMs: 0, failures: [] }
    },
    async setPlayMode(_, mode) {
      playing = mode === 'enter'
      return playing
    },
    async captureScreenshot(path) {
      return { path: path + '/shot.png', width: 640, height: 480, takenAt: Date.now() }
    },
    async build(_, request) {
      const { target, outputPath } = GameBuildRequest.parse(request)
      return { target, outputPath, ok: true, durationMs: 0, console: [] }
    },
    async healthCheck() {
      return { ok: true, checkedAt: Date.now() }
    },
  }
}
