import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync } from 'node:fs'
import { join } from 'node:path'
import { parsePlan, type CliWorktree, type PlanStep } from '@pitter/protocol'
import { key, args, filled, json, noControl, text, UsageError } from './args.js'
import { CliError, connectionFile } from './client.js'
import type { Io } from './io.js'
import { print } from './lookup.js'
import { deliver } from './plan-delivery.js'
import { git, locked, openPlan, review, type Run, type Wave } from './plan-store.js'
import { assign, clean, findTree, location, verify } from './plan-task.js'

const options = { ticket: text, json, worktree: text, new: text, 'make-pr': json, ship: json, 'approve-merge': text }
type Options = ReturnType<typeof args<typeof options>>['values']
const slugPattern = /^[A-Za-z0-9][A-Za-z0-9_-]{0,100}$/

async function waveFor(run: Run, current: CliWorktree, step: PlanStep) {
  const { io, state } = run
  const active = state.waves.find((w) => w.id === step.id)
  if (active) return active
  const prior = state.waves.at(-1)
  let baseBranch = prior?.branch ?? current.branch
  let base = prior?.head ?? (await git(io, io.cwd, 'rev-parse', 'HEAD'))
  if (prior && state.mode === 'ship') {
    baseBranch = 'origin/' + prior.prBase
    await git(io, io.cwd, 'fetch', 'origin', 'refs/heads/' + prior.prBase + ':refs/remotes/' + baseBranch)
    base = await git(io, io.cwd, 'rev-parse', baseBranch)
  }
  let treeId: string | undefined
  if (state.target) {
    const tree = await findTree(io, current, state.target)
    treeId = tree.id
    baseBranch = tree.branch
    base = await clean(io, tree.path)
  }
  const wave: Wave = { tree: treeId, id: step.id, base, baseBranch, request: io.uuid(), evidence: [] }
  state.waves.push(wave)
  run.save()
  return wave
}

function configure(run: Run, v: Options, slug: string) {
  const { state } = run
  if (!state.approved || !state.reviewed) throw new CliError('Review and approve this plan first.', 'waiting_approval')
  const mode = v.ship ? 'ship' : v['make-pr'] ? 'pr' : 'run'
  if (v['approve-merge'] && !v.ship) throw new UsageError('--approve-merge requires --ship.')
  if (v.worktree && v.new) throw new UsageError('Choose --new or --worktree.')
  if (state.mode && state.mode !== mode) throw new CliError('Resume with the original delivery mode.')
  if (state.mode && ((v.worktree && v.worktree !== state.target) || (v.new && v.new !== state.name)))
    throw new CliError('Resume with the original worktree.')
  setTicket(state, v)
  state.mode = mode
  state.target ??= filled('worktree', v.worktree)
  state.name ??= filled('new', v.new) ?? slug
}
async function executePlan(run: Run, v: Options, slug: string) {
  configure(run, v, slug)
  const { io, state, plan } = run
  if (state.target && state.mode !== 'run' && plan.steps.filter((s) => !s.done).length > 1)
    throw new UsageError('Use --new for multiple PRs.')
  const current = await location(io)
  if (state.host && (state.host !== current.hostId || state.origin !== current.id))
    throw new CliError('Resume from the original host and worktree.')
  state.host = current.hostId
  state.origin = current.id
  for (const step of plan.steps) {
    if (step.done) continue
    const w = await waveFor(run, current, step)
    if (w.done) continue
    for (;;) {
      if (!w.head) {
        await assign(run, step, w, current)
        await verify(run, step, w)
      }
      if (await deliver(run, w, step, current, v['approve-merge'])) break
    }
    run.finish(step, w)
    if (!v.json) io.out('Completed ' + step.id + ' ' + (w.url ?? w.path) + ' ' + (w.cleanup ?? '') + '\n')
  }
  print(io, v.json, state, () => plan.steps.length + '/' + plan.steps.length + ' complete.\n')
}

async function change(run: Run, command: string, v: Options, slug: string) {
  const { state, io, source } = run
  if (command === 'run') {
    try {
      await executePlan(run, v, slug)
    } catch (e) {
      if (v.json && e instanceof CliError) {
        print(io, true, { ...state, error: e.message }, () => '')
        e.printed = true
      }
      throw e
    }
    return
  }
  if (state.waves.length) throw new CliError('Execution already started.')
  if (command === 'review') {
    state.approved = false
    state.reviewed = false
    run.save()
    await review(
      io,
      io.cwd,
      'Check only that referenced files exist, instructions do not conflict, and acceptance criteria are executable.\n' +
        source,
    )
    state.reviewed = true
  } else {
    if (!state.reviewed) throw new CliError('Review this version first.')
    io.err(source.split('\n').map(noControl).join('\n') + '\n')
    if (!(await io.confirm?.('approve ' + slug + ' ' + state.hash)))
      throw new CliError('Explicit user approval required in a terminal.', 'waiting_approval')
    state.approved = true
  }
  run.save()
  print(io, v.json, state, () =>
    state.approved ? 'Approved.\n' : 'Review passed. Ask the user to approve this version.\n',
  )
}

async function commandPlan(command: string | undefined, argv: string[], io: Io) {
  if (!command || !['list', 'show', 'check', 'review', 'approve', 'run'].includes(command))
    throw new UsageError('Unknown plan command.')
  const { values, positionals } =
    command === 'run' ? args(argv, options, 1) : args(argv, { json }, command === 'list' ? 0 : 1)
  const dir = join(io.cwd, '.pitter', 'plans')
  const parent = join(io.cwd, '.pitter')
  if (existsSync(parent) && lstatSync(parent).isSymbolicLink()) throw new CliError('Invalid plan directory.')
  if (!existsSync(dir)) {
    if (command === 'list') return print(io, values.json, { plans: [] }, () => '\n')
    if (command === 'show' || command === 'check') throw new CliError('Plan not found.')
    mkdirSync(dir, { recursive: true })
  }
  if (realpathSync(dir) !== join(realpathSync(io.cwd), '.pitter', 'plans'))
    throw new CliError('Plan directory must be inside the repository.')
  if (command === 'list') {
    const plans = readdirSync(dir)
      .filter((f) => f.endsWith('.md') && slugPattern.test(f.slice(0, -3)))
      .map((f) => f.slice(0, -3))
      .sort()
    return print(io, values.json, { plans }, () => plans.join('\n') + '\n')
  }
  const slug = positionals[0]!
  if (!slugPattern.test(slug)) throw new UsageError('Invalid plan slug.')
  const file = join(dir, slug + '.md')
  if (!lstatSync(file).isFile()) throw new CliError('Expected a regular plan file.')
  const source = readFileSync(file, 'utf8')
  if (command === 'show') return print(io, values.json, { source }, () => source + '\n')
  if (command === 'check') {
    const plan = parsePlan(source)
    return print(io, values.json, plan, () => plan.steps.length + ' valid steps.\n')
  }
  if (connectionFile(io)) throw new CliError('Execute plans on the Pitter computer.')
  const gitDir = await git(io, io.cwd, 'rev-parse', '--absolute-git-dir')
  const store = join(gitDir, 'pitter-plans')
  mkdirSync(store, { recursive: true, mode: 0o700 })
  await locked(join(store, slug + '.state.json.lock'), () =>
    change(openPlan(io, dir, slug, gitDir), command, values, slug),
  )
}

export async function plan(command: string | undefined, argv: string[], io: Io) {
  try {
    await commandPlan(command, argv, io)
    return 0
  } catch (e) {
    if (e instanceof UsageError || e instanceof CliError) throw e
    throw new CliError(e instanceof Error ? e.message : 'Plan failed.')
  }
}

function setTicket(state: Run['state'], v: Options) {
  if (v.ticket !== undefined) {
    const id = key(v.ticket)
    if (state.mode && state.ticket !== id) throw new CliError('Resume with the original ticket.')
    state.ticket = id
  }
}
