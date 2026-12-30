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
const axis = z.number().min(-1000000).max(1000000)
const vector = z.tuple([axis, axis, axis])
export const UnityTransform = z.strictObject({
  action: z.literal('transform'),
  path,
  actor: z.string().regex(/^[\p{L}\p{N}_.-]{1,32}$/u),
  id: z.int32().refine((v) => v !== 0),
  field: z.enum(['position', 'rotation', 'scale']),
  before: vector,
  after: vector,
})
export type UnityTransform = z.infer<typeof UnityTransform>
const artist = { path, actor: UnityTransform.shape.actor }
const existing = { ...artist, id: UnityTransform.shape.id, expected: z.string().regex(/^[a-f0-9]{32}$/) }
const factor = z.number().min(0).max(1)
export const UnitySceneCommand = z.discriminatedUnion('action', [
  z.strictObject({
    ...artist,
    action: z.literal('create'),
    shape: z.enum(['Cube', 'Sphere', 'Capsule', 'Cylinder', 'Plane', 'Quad', 'Empty']),
    objectName: z
      .string()
      .regex(/^[\p{L}\p{N}_. -]{1,64}$/u)
      .refine((s) => s.trim() === s),
    to: vector,
  }),
  z.strictObject({ ...existing, action: z.literal('delete') }),
  z.strictObject({
    ...existing,
    action: z.literal('material'),
    finish: z.tuple([factor, factor]).optional(),
    color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  }),
  z.strictObject({
    ...existing,
    action: z.literal('animation'),
    track: z.enum(['position', 'scale', 'rotation']),
    time: z.number().min(0).max(3600),
    to: vector.nullable(),
  }),
])
export type UnitySceneCommand = z.infer<typeof UnitySceneCommand>
export function sceneSummary(q: UnitySceneCommand) {
  switch (q.action) {
    case 'create':
      return q.shape + ' · ' + q.objectName + ' @ ' + q.to.join(', ')
    case 'delete':
      return '− #' + q.id
    case 'material':
      return q.color + (q.finish ? ' · Metallic ' + q.finish[0] + ' · Smoothness ' + q.finish[1] : '')
    case 'animation':
      return q.track + ' · ' + q.time + ' s · ' + (q.to?.join(', ') ?? '− key')
  }
}
export const UnityFrame = z.object({
  name: z.string().max(512),
  point: vector,
  destination: vector,
  jpeg: z
    .string()
    .max(700000)
    .regex(/^[A-Za-z0-9+/]*={0,2}$/),
})
export type UnityFrame = z.infer<typeof UnityFrame>
export type UnityEdit = (
  | Omit<UnityTransform, 'path' | 'action'>
  | { actor: string; id: number; field: UnitySceneCommand['action']; summary: string }
) &
  UnityFrame & { original?: UnityFrame; phase: 'preview' | 'applied' | 'failed'; serial: string }
export const GameSceneNode = z.strictObject({
  name: z.string().max(512),
  id: z.int(),
  parent: z.int(),
  stamp: z.string().max(32).optional(),
  finish: z.number().array().max(2).optional(),
  tint: z.string().max(10).optional(),
  keys: z.array(z.string().max(150)).max(256).optional(),
  position: vector.optional(),
  rotation: vector.optional(),
  scale: vector.optional(),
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

const asset = path.regex(/^Assets\/[^\\]+\.(cs|json|asmdef|txt)$/)
export const GameCommand = z.discriminatedUnion('action', [
  UnityTransform,
  UnitySceneCommand,
  z.strictObject({ action: z.literal('readAsset'), path, asset }),
  z.strictObject({ action: z.literal('patchAsset'), path, asset, patch: GameAssetPatch }),
  z.strictObject({ action: z.enum(['detect', 'status', 'compile', 'console', 'shot', 'hierarchy']), path }),
  z.strictObject({ action: z.literal('play'), path, mode: z.enum(['enter', 'exit']) }),
  z.strictObject({ action: z.literal('test'), path, platform: GameTestPlatform }),
  z.strictObject({ action: z.literal('build'), path, target: BuildTarget }),
])
export type GameCommand = z.infer<typeof GameCommand>
export const GameReply = z.strictObject({ ok: z.boolean(), data: z.string().max(8388608) })

/** Native desktop only. The renderer cannot supply a path or executable. */
export const UnityAction = z.enum([
  'activity',
  'choose',
  'status',
  'hierarchy',
  'enter',
  'exit',
  'shot',
  'console',
  'EditMode',
  'PlayMode',
])
export type UnityAction = z.infer<typeof UnityAction>
export type UnityStudioResult = {
  project: string
  version: string
  edit?: UnityEdit
  connected?: boolean
  playing?: boolean
  agent?: { operation: string; status: 'waiting' | 'running' | 'declined' | 'failed' | 'done' }
  dimensions?: GameProject['dimensions']
  build?: GameBuildResult
  compile?: GameCompileResult
  nodes?: GameSceneNode[]
  image?: string
  tests?: GameTestResult
  logs?: GameConsoleEntry[]
  detail?: string
}
export type UnityStudioBridge = (action: UnityAction) => Promise<UnityStudioResult | null>
