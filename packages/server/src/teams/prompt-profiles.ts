import { createHash, randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import {
  closeSync,
  fstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from '../diagnostics/sync-fs.js'
import { join } from 'node:path'
import {
  familyMatches,
  matchProfile,
  ProfileAdapter,
  PromptProfile,
  PromptProfileId,
  type ProfileTarget,
} from '@pitter/protocol'

type Definition = Omit<PromptProfile, 'hash'>
const gateway = (id: 'deepseek' | 'glm' | 'kimi' | 'grok', focus: string): Definition => ({
  id,
  version: 1,
  match: familyMatches[id],
  instructionFile: 'AGENTS.md',
  adapter: [
    focus,
    'Use the exact command listed by pitter help.',
    'Read its input schema before filling in arguments.',
    'Keep IDs as strings, including punctuation.',
    'Submit one complete argument object per call.',
    'Ask which target to use when more than one matches.',
    'If a call fails, report the rejected field before retrying.',
    'Check the returned status before describing an action as complete.',
  ].join('\n'),
})

const definitions: Definition[] = [
  {
    id: 'claude',
    version: 1,
    match: familyMatches.claude,
    instructionFile: 'CLAUDE.md',
    adapter: `Start with the next concrete step.
Before requesting approval, name the target and the change.
Wait for the decision before taking that step.
Make one dependent tool call at a time.
Inspect its result before choosing the next call.
Quote paths exactly as Pitter returned them.
Distinguish a dispatched task from a finished one.
Close with the outcome and any decision still needed.`,
  },
  {
    id: 'gpt',
    version: 1,
    match: familyMatches.gpt,
    instructionFile: 'AGENTS.md',
    adapter: `Check that the pitter CLI is available before using it.
If it is missing, say which step is blocked.
Look up unfamiliar options with --help.
Use the identifiers returned by the list command.
Read the selected record before changing it.
Check command status and inspect the result.
Use a table when comparing several tasks.
When JSON is requested, return one valid document.`,
  },
  {
    id: 'antigravity',
    version: 1,
    match: familyMatches.antigravity,
    instructionFile: 'AGENTS.md',
    adapter: `Lead findings with the source path and line number when available.
Locate the relevant symbol before reading a large file.
Read the smallest range that includes its context.
Separate source evidence from your interpretation.
Use pitter session show to confirm the selected session.
Limit history reads to the question at hand.
Quote only the relevant part of tool output.
Identify gaps when evidence is incomplete.`,
  },
  gateway('deepseek', 'Separate the proposed operation from the observed result.'),
  gateway('glm', 'Check each required argument against the selected Pitter command.'),
  gateway('kimi', 'Extract the target identifiers from long context before acting.'),
  gateway('grok', 'Use the latest Pitter status for claims about active work.'),
  { id: 'generic', version: 1, match: {}, instructionFile: 'AGENTS.md', adapter: '' },
]

function materialize(def: Definition, adapter: string): PromptProfile {
  const value = { ...def, adapter }
  return PromptProfile.parse({ ...value, hash: createHash('sha256').update(JSON.stringify(value)).digest('hex') })
}
const defaults = definitions.map((d) => materialize(d, d.adapter))

/** Recheck the Markdown on access, even on platforms without a reliable file watcher. */
export class PromptProfiles {
  private cache = new Map<PromptProfileId, PromptProfile>()
  constructor(private readonly dataDir?: string) {}
  invalidate() {
    this.cache.clear()
  }
  list() {
    return defaults.map((p) => this.get(p.id))
  }
  family(target: ProfileTarget) {
    return matchProfile(target, defaults)
  }
  resolve(target: ProfileTarget) {
    return this.get(this.family(target))
  }
  get(id: PromptProfileId) {
    PromptProfileId.parse(id)
    const base = defaults.find((p) => p.id === id)!
    if (!this.dataDir) return base
    let fd: number | undefined
    try {
      fd = openSync(
        join(this.dataDir, 'profiles', id + '.md'),
        constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
      )
      const stat = fstatSync(fd)
      if (!stat.isFile() || stat.size > 32000) return base
      const parsed = ProfileAdapter.safeParse(readFileSync(fd, 'utf8'))
      if (!parsed.success) return base
      const cached = this.cache.get(id)
      if (cached?.adapter === parsed.data) return cached
      const updated = materialize(
        definitions.find((p) => p.id === id)!,
        parsed.data,
      )
      this.cache.set(id, updated)
      return updated
    } catch (err) {
      if (['ENOENT', 'ELOOP'].includes((err as NodeJS.ErrnoException).code ?? '')) return base
      throw err
    } finally {
      if (fd !== undefined) closeSync(fd)
    }
  }
  save(id: PromptProfileId, adapter: string | null) {
    if (!this.dataDir) throw new Error('Profile storage is unavailable.')
    const dir = join(this.dataDir, 'profiles')
    const path = join(dir, PromptProfileId.parse(id) + '.md')
    if (adapter === null) rmSync(path, { force: true })
    else {
      mkdirSync(dir, { recursive: true, mode: 0o700 })
      const tmp = path + '.' + randomUUID()
      try {
        writeFileSync(tmp, ProfileAdapter.parse(adapter), { mode: 0o600, flag: 'wx' })
        renameSync(tmp, path)
      } finally {
        rmSync(tmp, { force: true })
      }
    }
    this.invalidate()
    return this.get(id)
  }
}
