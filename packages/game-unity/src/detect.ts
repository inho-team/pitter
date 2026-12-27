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
  const two = packages.some((s) => /^com\.unity\.(feature\.2d$|2d\.)/.test(s))
  const graphics = 'ProjectSettings/GraphicsSettings.asset'
  const pipeline =
    existsSync(join(dir, graphics)) && /m_CustomRenderPipeline:\s*\{fileID:\s*[1-9]/.test(read(dir, graphics))
  const three =
    pipeline ||
    packages.some((s) => /^com\.unity\.(feature\.3d$|render-pipelines\.(universal|high-definition)$)/.test(s))
  return GameProject.parse({
    id: 'unity-' + createHash('sha256').update(dir).digest('hex').slice(0, 24),
    engine: 'unity',
    path: dir,
    editorVersion,
    packages: packages.slice(0, 128),
    dimensions: two ? (three ? ['2d', '3d'] : ['2d']) : ['3d'],
  })
}
