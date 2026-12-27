import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { referenceData, referenceSets } from '../../../packages/server/src/knowledge/references.ts'

export const referenceDefines = { __PITTER_DESKTOP_REFERENCES__: 'true' }

// out/knowledge is inside the verified Mac asar. Only its notice also goes outside.
export async function bundleReferences(knowledge) {
  const dir = join(knowledge, 'references')
  await mkdir(dir, { recursive: true })
  for (const entry of referenceSets) {
    const rows = await referenceData(entry)
    await writeFile(join(dir, entry.set + '.json'), JSON.stringify(rows))
  }
  const notices = [
    'packages/design',
    'packages/cli',
    'docs/video-production',
    'docs/architecture',
    'docs/security-review',
    'docs/release-compliance',
  ]
  const parts = await Promise.all(
    notices.map((folder) => readFile(new URL('../../../' + folder + '/NOTICE.md', import.meta.url), 'utf8')),
  )
  return '\n\n# Offline references\n\n' + parts.join('\n\n---\n\n')
}
