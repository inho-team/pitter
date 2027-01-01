import { constants } from 'node:fs'
import { closeSync, fstatSync, lstatSync, openSync, readSync, realpathSync } from '../diagnostics/sync-fs.js'
import { join } from 'node:path'
import * as z from 'zod'

export type ManagedEngine = 'codex' | 'claude'
export type ProfileRef = { id: string; stamp: string }
export type ProfileHome = () => { engine: ManagedEngine; path: string }

export function profileUnavailable(): never {
  throw new Error('This chat profile is unavailable. Check the profile folder and account settings on this device.')
}

const id = z
  .string()
  .regex(/^[a-zA-Z0-9_-]{1,64}$/)
  .refine((s) => !/^(default|con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(s))
const entry = z.strictObject({ id, label: z.string().max(64).optional() })
const manifest = z.strictObject({ profiles: z.array(entry).max(32) })
const limit = 16384

// The only file Pitter reads is its own bounded opt-in manifest, never a provider's files.
function readManifest(path: string) {
  const info = lstatSync(path, { throwIfNoEntry: false })
  if (!info) return
  if (!info.isFile() || info.nlink !== 1 || info.size > limit) profileUnavailable()
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const opened = fstatSync(fd)
    if (
      !opened.isFile() ||
      opened.dev !== info.dev ||
      opened.ino !== info.ino ||
      opened.nlink !== 1 ||
      opened.size > limit
    )
      profileUnavailable()
    const buf = Buffer.alloc(limit + 1)
    const n = readSync(fd, buf)
    if (n !== opened.size) profileUnavailable()
    const { profiles } = manifest.parse(JSON.parse(buf.toString('utf8', 0, n)))
    if (new Set(profiles.map((p) => p.id.toLowerCase())).size !== profiles.length) profileUnavailable()
    return profiles
  } finally {
    closeSync(fd)
  }
}

function directory(path: string) {
  const info = lstatSync(path, { bigint: true })
  if (!info.isDirectory()) profileUnavailable()
  return [info.dev, info.ino, info.birthtimeNs].join(':')
}

export function configuredProfiles(dataDir: string, engine: ManagedEngine) {
  try {
    directory(dataDir)
    const root = join(realpathSync.native(dataDir), 'provider-profiles')
    if (!lstatSync(root, { throwIfNoEntry: false })) return
    directory(root)
    return readManifest(join(root, engine + '.json'))
  } catch {
    profileUnavailable()
  }
}

function locate(dataDir: string, engine: ManagedEngine, name: string) {
  try {
    const root = join(realpathSync.native(dataDir), 'provider-profiles')
    const parent = join(root, engine)
    const path = join(parent, id.parse(name))
    directory(root)
    directory(parent)
    const stamp = directory(path)
    if (realpathSync.native(path) !== path) profileUnavailable()
    return { path, stamp }
  } catch {
    profileUnavailable()
  }
}

export function pinProfile(dataDir: string, engine: ManagedEngine, name: string): ProfileRef {
  return { id: name, stamp: locate(dataDir, engine, name).stamp }
}

export function profileHome(dataDir: string | undefined, engine: string, ref?: ProfileRef): ProfileHome | undefined {
  if (ref === undefined) return
  if (!ref || !dataDir || (engine !== 'codex' && engine !== 'claude')) profileUnavailable()
  return () => {
    if (!configuredProfiles(dataDir, engine)?.some((p) => p.id === ref.id)) profileUnavailable()
    const { path, stamp } = locate(dataDir, engine, ref.id)
    if (stamp !== ref.stamp) profileUnavailable()
    return { engine, path }
  }
}

export function profileEnvironment(profile?: ReturnType<ProfileHome>) {
  const env: NodeJS.ProcessEnv = {}
  for (const [name, value] of Object.entries(process.env)) {
    if (
      /^(?:PATH|HOME|USER|LOGNAME|SHELL|LANG|LC_ALL|LC_CTYPE|TMP|TEMP|TMPDIR|SystemRoot|USERPROFILE|APPDATA|LOCALAPPDATA|ProgramFiles|XDG_(?:DATA|CACHE|CONFIG|STATE)_HOME|HTTPS?_PROXY|NO_PROXY|SSL_CERT_FILE|NODE_EXTRA_CA_CERTS|CLAUDE_CONFIG_DIR|CODEX_HOME)$/i.test(
        name,
      )
    )
      env[name] = value
  }
  if (profile) {
    const { engine, path } = profile
    const key = engine === 'codex' ? 'CODEX_HOME' : 'CLAUDE_CONFIG_DIR'
    for (const k of Object.keys(env)) if (k.toUpperCase() === key) delete env[k]
    env[key] = path
  }
  return env
}
