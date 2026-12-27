import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { GameProject } from '@pitter/protocol'
import * as z from 'zod'
import { project, read } from './paths.js'

export function detect(root: string, path: string) {
  const dir = project(root, path)
  const editorVersion = /^m_EditorVersion:\s*([0-9]+\.\d+\.\d+[abfp]\d+)\s*$/m.exec(
    read(dir, 'ProjectSettings/ProjectVersion.txt'),
  )?.[1]
  const manifest = z
    .object({ dependencies: z.record(z.string(), z.string()) })
    .parse(JSON.parse(read(dir, 'Packages/manifest.json')))
  const packages = Object.keys(manifest.dependencies)
  const settings = 'ProjectSettings/EditorSettings.asset'
  const defaultsTo2D =
    existsSync(join(dir, settings)) && /^\s*m_DefaultBehaviorMode:\s*1\s*$/m.test(read(dir, settings))
  const two = defaultsTo2D || packages.some((s) => /^com\.unity\.(feature\.2d$|2d\.)/.test(s))
  const graphics = 'ProjectSettings/GraphicsSettings.asset'
  const pipeline =
    existsSync(join(dir, graphics)) && /m_CustomRenderPipeline:\s*\{fileID:\s*[1-9]/.test(read(dir, graphics))
  const three =
    packages.includes('com.unity.feature.3d') ||
    packages.includes('com.unity.render-pipelines.high-definition') ||
    (!defaultsTo2D && (pipeline || packages.includes('com.unity.render-pipelines.universal')))
  return GameProject.parse({
    id: 'unity-' + createHash('sha256').update(dir).digest('hex').slice(0, 24),
    engine: 'unity',
    path: dir,
    editorVersion,
    packages: packages.slice(0, 128),
    dimensions: two ? (three ? ['2d', '3d'] : ['2d']) : ['3d'],
  })
}
