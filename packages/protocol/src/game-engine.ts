import * as z from 'zod'
const count = z.int().nonnegative()
const path = z
  .string()
  .min(1)
  .max(1024)
  .refine((v) => !v.includes('\0') && !v.split(/[\\/]/).includes('..'))
export const GameEngineKind = z.enum(['unity'])
export const GameEngineId = z.string().regex(/^[a-z][a-z0-9-]{0,39}$/)
export const BuildTarget = z.enum(['StandaloneWindows64', 'StandaloneOSXUniversal', 'Android', 'iOS', 'WebGL'])
const targets = z.array(BuildTarget).refine((v) => new Set(v).size === v.length)
export const GameEngineCapabilities = z
  .strictObject({
    supports2D: z.boolean(),
    supports3D: z.boolean(),
    supportsPlayMode: z.boolean(),
    supportsBatchBuild: z.boolean(),
    buildTargets: targets,
    supportsLiveBridge: z.boolean().optional(),
  })
  .refine((v) => v.supports2D || v.supports3D)
export const GameProject = z.strictObject({
  id: GameEngineId,
  engine: GameEngineKind,
  editorVersion: z.string().min(1).max(64),
  path: path.regex(/^(?:\/|[a-z]:[\\/])/i),
  dimensions: z
    .array(z.enum(['2d', '3d']))
    .min(1)
    .max(2)
    .refine((v) => new Set(v).size === v.length),
  packages: z.array(z.string().max(128)).max(128).optional(),
})
const message = z.string().max(4000)
export const GameConsoleEntry = z.strictObject({
  level: z.enum(['error', 'warning', 'info', 'log']),
  message,
  file: z.string().max(512).optional(),
  line: z.int().positive().optional(),
  at: count,
})
const consoleEntries = z.array(GameConsoleEntry).max(500)
export const GameCompileResult = z.strictObject({
  ok: z.boolean(),
  errors: count,
  warnings: count,
  durationMs: count,
  console: consoleEntries,
  logPath: path.optional(),
})
export const GameTestPlatform = z.enum(['EditMode', 'PlayMode'])
export const GameTestResult = z.strictObject({
  platform: GameTestPlatform,
  passed: count,
  failed: count,
  skipped: count,
  durationMs: count,
  failures: z.array(z.strictObject({ name: z.string().max(512), message })).max(100),
  reportXml: path.optional(),
})
export const GameBuildRequest = z.strictObject({
  target: BuildTarget,
  outputPath: path,
  development: z.boolean().default(false),
  scenes: z.array(z.string().max(512)).max(64).optional(),
})
export const GameBuildResult = z.strictObject({
  target: BuildTarget,
  ok: z.boolean(),
  outputPath: path,
  bytes: count.optional(),
  durationMs: count,
  console: consoleEntries,
})
export const GameScreenshot = z.strictObject({
  path,
  width: z.int().positive(),
  height: z.int().positive(),
  takenAt: count,
})
export const GameEngineStatus = z.strictObject({
  found: z.boolean(),
  editorPath: path.optional(),
  editorVersion: z.string().max(64).optional(),
  bridgeConnected: z.boolean(),
  availableTargets: targets,
  detail: z.string().max(1000).optional(),
})
export const GameSceneNode = z.strictObject({
  name: z.string().max(512),
  id: z.int(),
  parent: z.int(),
  components: z.array(z.string().max(512)).max(256),
})
export const GameAssetPatch = z.strictObject({ before: z.string().max(262144), after: z.string().max(262144) })
export const GameAssetDiff = z.strictObject({ path, changed: z.boolean() })
export type GameEngineKind = z.infer<typeof GameEngineKind>
export type GameEngineId = z.infer<typeof GameEngineId>
export type BuildTarget = z.infer<typeof BuildTarget>
export type GameEngineCapabilities = z.infer<typeof GameEngineCapabilities>
export type GameProject = z.infer<typeof GameProject>
export type GameConsoleEntry = z.infer<typeof GameConsoleEntry>
export type GameCompileResult = z.infer<typeof GameCompileResult>
export type GameTestPlatform = z.infer<typeof GameTestPlatform>
export type GameTestResult = z.infer<typeof GameTestResult>
export type GameBuildRequest = z.infer<typeof GameBuildRequest>
export type GameBuildResult = z.infer<typeof GameBuildResult>
export type GameScreenshot = z.infer<typeof GameScreenshot>
export type GameEngineStatus = z.infer<typeof GameEngineStatus>
export type GameSceneNode = z.infer<typeof GameSceneNode>
export type GameAssetPatch = z.infer<typeof GameAssetPatch>
export type GameAssetDiff = z.infer<typeof GameAssetDiff>

export const GameCommand = z.discriminatedUnion('action', [
  z.strictObject({ action: z.enum(['detect', 'status', 'compile', 'console', 'shot', 'hierarchy']), path }),
  z.strictObject({ action: z.literal('play'), path, mode: z.enum(['enter', 'exit']) }),
  z.strictObject({ action: z.literal('test'), path, platform: GameTestPlatform }),
  z.strictObject({ action: z.literal('build'), path, target: BuildTarget }),
])
export type GameCommand = z.infer<typeof GameCommand>
export const GameReply = z.strictObject({ ok: z.boolean(), data: z.string().max(8388608) })
