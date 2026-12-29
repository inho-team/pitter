import { createHash } from 'node:crypto'
import { readFile, readdir, realpath, stat } from 'node:fs/promises'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import type { DebugProfile } from '@pitter/protocol'
import * as z from 'zod'
import { redact } from './debug-redact.js'

const launch = z.object({
  request: z.literal('launch'),
  type: z.enum(['node', 'pwa-node', 'debugpy', 'python']),
  name: z.string().min(1).max(120),
  program: z.string().min(1).max(512),
  args: z.array(z.string().max(512)).max(32).default([]),
  cwd: z.literal('${workspaceFolder}').optional(),
  runtimeExecutable: z.never().optional(),
  runtimeArgs: z.never().optional(),
  env: z.never().optional(),
  envFile: z.never().optional(),
  preLaunchTask: z.never().optional(),
})

type Candidate = Omit<DebugProfile, 'digest'>
const manager = /^(node|python3?)$/
const safeName = /^[\w][\w.:-]{0,100}$/

function safe(value: string) {
  return (
    !/[\p{Cc}\p{Cf}]|\$\{|\b(?:password|passwd|token|secret|authorization|cookie|api[_-]?key)\b/iu.test(value) &&
    redact(value) === value
  )
}

function local(root: string, file: string) {
  const path = relative(root, file)
  return path && !isAbsolute(path) && path !== '..' && !path.startsWith('..' + sep)
}

export async function projectFile(root: string, file: string) {
  const path = resolve(root, file)
  if (!local(root, path)) return
  const actual = await realpath(path).catch(() => undefined)
  if (!actual || !local(root, actual)) return
  const info = await stat(actual).catch(() => undefined)
  if (info?.isFile() && info.size <= 4 * 1024 * 1024) return actual
}

async function config(root: string, file: string): Promise<unknown> {
  try {
    const path = await projectFile(root, file)
    if (path) return JSON.parse(await readFile(path, 'utf8'))
  } catch {
    return undefined
  }
}

function runtime(file: string) {
  if (/\.py$/i.test(file)) return 'python'
  if (/\.[cm]?js$/i.test(file)) return 'node'
}

function entry(root: string, path: string) {
  const file = relative(root, resolve(root, path)).split(sep).join('/')
  if (!file.startsWith('-') && safe(file)) return file
}

async function launchProfiles(root: string): Promise<Candidate[]> {
  const data = z.object({ configurations: z.array(z.unknown()) }).safeParse(await config(root, '.vscode/launch.json'))
  if (!data.success) return []
  const profiles: Candidate[] = []
  for (const [index, value] of data.data.configurations.slice(0, 64).entries()) {
    const parsed = launch.safeParse(value)
    if (!parsed.success) continue
    const { name, type, args } = parsed.data
    const program = entry(root, parsed.data.program.replace(/^\$\{workspaceFolder\}[\\/]/, ''))
    const kind = type.endsWith('node') ? 'node' : 'python'
    if (!program || runtime(program) !== kind || !safe(name) || !safe(args.join(' '))) continue
    profiles.push({ id: 'launch:' + index, label: name, kind, program, args })
  }
  return profiles
}

function parseLiteralScript(root: string, name: string, command: string): Candidate | undefined {
  if (!safe(name) || !safeName.test(name) || command.length > 2048 || !safe(command)) return
  const [bin, ...args] = command.trim().split(/ +/)
  if (!bin || !/^[\w][\w.-]*$/.test(bin) || args.some((arg) => !/^[\w./:@=,+-]+$/.test(arg))) return
  let program = 'node_modules/.bin/' + bin
  if (manager.test(bin)) {
    const file = args.shift()
    if (!file || file.startsWith('-') || isAbsolute(file)) return
    program = entry(root, file) ?? ''
    if (runtime(program) !== (bin === 'node' ? 'node' : 'python')) return
  } else if (process.platform === 'win32') return
  return { id: 'script:' + name, label: name, kind: 'script', program, args, command }
}

async function packageProfiles(root: string): Promise<Candidate[]> {
  const data = z.object({ scripts: z.record(z.string(), z.unknown()) }).safeParse(await config(root, 'package.json'))
  if (!data.success) return []
  return Object.entries(data.data.scripts)
    .slice(0, 64)
    .flatMap(([name, value]) => {
      const profile = typeof value === 'string' ? parseLiteralScript(root, name, value) : undefined
      return profile ? [profile] : []
    })
}

async function files(root: string): Promise<Candidate[]> {
  const profiles: Candidate[] = []
  for (const file of (await readdir(root, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
    const program = file.name
    const kind = runtime(program)
    if (!kind || !file.isFile() || !safe(program) || program.startsWith('-') || program.startsWith('.')) continue
    profiles.push({ id: kind + ':' + program, label: program, kind, program, args: [] })
    if (profiles.length === 64) break
  }
  return profiles
}

async function verify(root: string, profile: Candidate): Promise<DebugProfile | undefined> {
  const file = await projectFile(root, profile.program)
  if (!file) return
  const content = await readFile(file).catch(() => undefined)
  if (!content) return
  const digest = createHash('sha256')
    .update(JSON.stringify([file, profile]))
    .update(content)
    .digest('hex')
  return { ...profile, digest }
}

export async function discover(root: string, id?: string) {
  const directory = await realpath(root)
  const groups = await Promise.all([packageProfiles(directory), launchProfiles(directory), files(directory)])
  const profiles: DebugProfile[] = []
  for (const candidate of groups.flat()) {
    if (id && candidate.id !== id) continue
    const profile = await verify(directory, candidate)
    if (profile) profiles.push(profile)
  }
  return profiles
}
