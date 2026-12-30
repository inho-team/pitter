import { z } from 'zod'

const id = z.string().regex(/^[a-z0-9][a-z0-9-]*\.[a-z0-9][a-z0-9-]*$/)
const extension = z.string().regex(/^[a-z0-9][a-z0-9_+-]{0,15}$/)
const version = z.string().regex(/^\d+\.\d+\.\d+(?:[-+][\w.+-]+)?$/)
const release = z.object({
  name: z.string().optional(),
  version,
  minimumPitter: version,
  commit: z.string().regex(/^[a-f0-9]{40}$/),
  contentHash: z.string().regex(/^[a-f0-9]{64}$/),
  execution: z.string().min(1),
  fileTypes: z.array(extension).default([]),
  editorFileTypes: z.array(extension).default([]),
  types: z.array(z.string()).default([]),
})
const listing = z.object({
  id,
  description: z.string().optional(),
  categories: z.array(z.string()).default([]),
  source: z.object({ kind: z.literal('git'), url: z.string().min(1), ref: z.string().min(1) }),
})
const catalog = z.object({
  catalogVersion: z.literal(2).optional(),
  name: z.string().min(1),
  owner: z.string().min(1),
  plugins: z.array(z.unknown()),
})
const legacy = listing.transform((data) => ({ ...data, releases: [] }))
const published = listing.extend({ releases: z.array(release).min(1) })
export type PluginListing = Omit<z.infer<typeof listing>, 'source'> &
  Pick<z.infer<typeof release>, 'fileTypes' | 'editorFileTypes' | 'types'> &
  Partial<Pick<z.infer<typeof release>, 'name' | 'version' | 'minimumPitter' | 'execution'>>

// Local previews do not carry installation instructions or download locations.
export function readListings(raw: unknown): PluginListing[] {
  const { catalogVersion, plugins } = catalog.parse(raw)
  const found = new Map<string, PluginListing>()
  for (const row of plugins) {
    const result = catalogVersion === 2 ? published.safeParse(row) : legacy.safeParse(row)
    if (!result.success) {
      if (!catalogVersion) throw result.error
      continue
    }
    const { id, description, categories } = result.data
    if (found.has(id)) {
      if (!catalogVersion) throw Error('Duplicate plugin')
      continue
    }
    if (categories.includes('skills')) continue
    const latest = result.data.releases[0]
    const { name, version, minimumPitter, execution, fileTypes = [], editorFileTypes = [], types = [] } = latest ?? {}
    found.set(id, {
      id,
      description,
      categories,
      name,
      version,
      minimumPitter,
      execution,
      fileTypes,
      editorFileTypes,
      types,
    })
  }
  return [...found.values()]
}

export type SuggestionOptions = { pluginFileTypeSuggestions?: boolean; pluginDismissedFileTypes?: string[] }
const revocations = z.object({
  version: z.literal(1),
  generatedAt: z.iso.datetime({ offset: true }),
  plugins: z.array(z.object({ pluginKey: id, reason: z.string().min(1) })),
})

export const suggestionRules = {
  fileTypeOfPath(path: string) {
    const file = path.split(/[\\/]/).at(-1)!
    const dot = file.lastIndexOf('.')
    if (dot <= 0) return null
    return extension.safeParse(file.slice(dot + 1).toLowerCase()).data ?? null
  },
  normalizePluginFileTypeSuggestionSettings(input: Record<string, unknown>): SuggestionOptions {
    const options: SuggestionOptions = {}
    if (typeof input.pluginFileTypeSuggestions === 'boolean')
      options.pluginFileTypeSuggestions = input.pluginFileTypeSuggestions
    if (Array.isArray(input.pluginDismissedFileTypes)) {
      const recent = new Set<string>()
      for (const item of input.pluginDismissedFileTypes) {
        if (extension.safeParse(item).success) {
          recent.delete(item)
          recent.add(item)
        }
      }
      options.pluginDismissedFileTypes = [...recent].slice(-256)
    }
    return options
  },
  blockedKeys(raw: unknown) {
    const list = revocations.parse(raw)
    const age = Date.now() - Date.parse(list.generatedAt)
    if (age < -300000 || age > 90 * 86400000) throw Error('Invalid revocation date')
    return list.plugins.map((row) => row.pluginKey)
  },
}
