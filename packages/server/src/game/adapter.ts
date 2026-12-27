import type * as G from '@pitter/protocol'
export type { GameEngineCapabilities } from '@pitter/protocol'
export interface GameEngineAdapter {
  readonly id: G.GameEngineKind
  readonly capabilities: G.GameEngineCapabilities
  detectProject(path: string): Promise<G.GameProject>
  status(path: string): Promise<G.GameEngineStatus>
  readHierarchy(path: string, scene?: string): Promise<G.GameSceneNode[]>
  readAsset(path: string, asset: string): Promise<string>
  patchAsset(path: string, asset: string, patch: G.GameAssetPatch): Promise<G.GameAssetDiff>
  compile(path: string): Promise<G.GameCompileResult>
  console(path: string, since?: number): Promise<G.GameConsoleEntry[]>
  runTests(path: string, platform: G.GameTestPlatform, filter?: string): Promise<G.GameTestResult>
  editScene?(command: G.UnitySceneCommand): Promise<{ id: number; node?: G.GameSceneNode }>
  transform?(command: G.UnityTransform): Promise<{ id: number; field: string; value: number[] }>
  setPlayMode?(path: string, mode: 'enter' | 'exit'): Promise<boolean>
  captureScreenshot(
    path: string,
    options?: { camera?: string; width?: number; height?: number },
  ): Promise<G.GameScreenshot>
  build(path: string, request: G.GameBuildRequest): Promise<G.GameBuildResult>
  healthCheck(path: string): Promise<{ ok: boolean; detail?: string; checkedAt: number }>
}
