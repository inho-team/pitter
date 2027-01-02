import { AsyncLocalStorage } from 'node:async_hooks'
import type { ParseArgsConfig } from 'node:util'
import { CLI_RISK, cliRisk, flat, noControl, optionFix, protectedField, type CliRisk } from '@pitter/protocol'
import { isWaiting, OutcomeUnknown, type CliError } from './client.js'
import type { Io } from './io.js'

type Details = { field?: string; got?: string; expected?: string[]; hint?: string }
/** Incorrect use (exit code 2). */
export class UsageError extends Error {
  constructor(
    message: string,
    readonly details: Details = {},
  ) {
    super(message)
  }
}
type Context = { argv: string[]; io: Io; risk: CliRisk; json: boolean; command: string }
const context = new AsyncLocalStorage<Context>()
const quote = (s: string) => (/^[\w./:@=-]+$/.test(s) ? s : "'" + s.replaceAll("'", "'\\''") + "'")
const shell = (argv: string[]) => ['pitter', ...argv.map(quote)].join(' ')

export function withCorrection(argv: string[], io: Io, dispatch: (a: string[], io: Io) => Promise<number>) {
  const clean: string[] = []
  let invalid = false
  let json = io.env.PITTER_ERROR_JSON === '1'
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--') {
      clean.push(...argv.slice(i))
      break
    }
    const arg = argv[i]!
    if (arg === '--error' || arg.startsWith('--error=')) {
      const value = arg === '--error' ? argv[++i] : arg.slice('--error='.length)
      if (value === 'json') json = true
      else invalid = true
    } else clean.push(arg)
  }
  const command = [3, 2, 1].map((n) => clean.slice(0, n).join(' ')).find((k) => Object.hasOwn(CLI_RISK, k)) ?? ''
  return context.run({ argv: clean, io, json, command, risk: cliRisk(command, clean) }, () => {
    if (!invalid) return dispatch(clean, io)
    reportUsage(
      new UsageError('Invalid value for --error. Expected json.', { field: '--error', expected: ['json'] }),
      io,
    )
    return Promise.resolve(2)
  })
}

function retry(ctx: Context, changes: Map<number, string>) {
  if (ctx.risk !== 'change' || ctx.argv.some((s) => noControl(s) !== s)) return
  return shell(ctx.argv.map((s, i) => changes.get(i) ?? s))
}

function resolveOption(token: string, options: NonNullable<ParseArgsConfig['options']>, ctx: Context) {
  const names = Object.keys(options)
  const [raw] = token.split('=', 1) as [string]
  const name = raw.slice(2),
    suffix = token.slice(raw.length)
  const known = Object.hasOwn(options, name)
  const { expected, fix } = known ? { expected: [name], fix: undefined } : optionFix(name, names)
  const target = fix?.to ?? name
  const choices = expected.map((s) => '--' + s)
  if (!known && !fix) {
    const tip =
      choices.length === 1 && ctx.risk !== 'irreversible'
        ? ' Did you mean ' + choices[0] + '?'
        : choices.length
          ? ' Expected ' + choices.join(' or ') + '.'
          : ''
    throw new UsageError('Unknown option ' + raw + '.' + tip, { field: raw, got: raw, expected: choices })
  }
  const flag = options[target]!.type === 'boolean'
  const replacement = '--' + target + (flag && suffix === '=true' && !protectedField(target) ? '' : suffix)
  return { raw, target, suffix, choices, flag, replacement }
}

export function correctOptions(argv: string[], options: NonNullable<ParseArgsConfig['options']>) {
  const ctx = context.getStore()
  if (!ctx) return argv
  const fixed = [...argv],
    changes = new Map<number, string>()
  const offset = ctx.argv.length - argv.length
  const seen = new Set<string>()
  let first: Details | undefined
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i]!
    if (token === '--') break
    if (!token.startsWith('--') || token === '--help') continue
    const { raw, target, suffix, choices, flag, replacement } = resolveOption(token, options, ctx)
    const changed = replacement !== token
    if ((changed && seen.has(target)) || (!changed && [...changes.values()].some((v) => v.split('=')[0] === raw)))
      throw new UsageError('Duplicate option --' + target + '.', { field: raw })
    seen.add(target)
    if (changed) {
      first ??= { field: raw, got: token, expected: choices }
      fixed[i] = replacement
      changes.set(offset + i, replacement)
    }
    if (!flag && !suffix && argv[i + 1] && !argv[i + 1]!.startsWith('-')) i++
  }
  if (first && ctx.risk !== 'read')
    throw new UsageError('Invalid option ' + first.got + '. Expected ' + first.expected![0] + '.', {
      ...first,
      hint: retry(ctx, changes),
    })
  for (const [index, to] of changes) ctx.io.err(flat('corrected: ' + ctx.argv[index] + ' → ' + to) + '\n')
  return fixed
}

export function numericValue(name: string, value: string) {
  const ctx = context.getStore()
  if (!ctx || protectedField(name) || value === value.trim() || !/^\d+$/.test(value.trim())) return value
  const field = '--' + name
  if (ctx.risk === 'read') {
    ctx.io.err('corrected: ' + field + ' → ' + value.trim() + '\n')
    return value.trim()
  }
  const i = ctx.argv.findIndex((s, i) => s === field + '=' + value || (s === value && ctx.argv[i - 1] === field))
  const hint = i < 0 ? undefined : retry(ctx, new Map([[i, ctx.argv[i]!.replace(value, value.trim())]]))
  throw new UsageError(field + ' expects an integer without spaces.', {
    field,
    got: value,
    expected: ['integer'],
    hint,
  })
}

const NEXT: Record<string, string> = {
  user_in_control: 'Wait until the user hands control back in Pitter, then run the same command again.',
  waiting_approval: 'Wait for the user to answer in Pitter, then run the same command again.',
  not_found: 'Check the ID with the matching list command.',
  circuit_broken:
    'Tell the user what failed three times and wait for their answer. Do not start this work again on your own.',
  frame_stale: 'Run pitter computer read --shot again and choose the coordinates from the new capture.',
  forbidden: 'Ask the user to run this from a chat or computer that has access.',
}

/** The same command with the request ID that keeps it from being handled twice. */
function again(argv: string[], id: string) {
  const end = argv.includes('--') ? argv.indexOf('--') : argv.length
  const head = argv.slice(0, end)
  const at = head.findIndex((s) => s === '--retry' || s.startsWith('--retry='))
  if (at >= 0) head.splice(at, head[at] === '--retry' ? 2 : 1)
  return shell([...head, '--retry', id, ...argv.slice(end)])
}

function nextSteps(e: CliError, code: string, ctx: Context) {
  const { nextSteps: given, check = [], retry: id } = e.details
  if (given?.length) return given
  if (id || check.length) return [...check, ...(id ? [again(ctx.argv, id)] : [])]
  if (code === 'outcome_unknown')
    return [ctx.risk === 'read' ? shell(ctx.argv) : 'Check the current state before running the command again.']
  return Object.hasOwn(NEXT, code) ? [NEXT[code]!] : []
}

/** Reports a command that failed to run and gives its exit code. Plain text adds only the steps the message does not have. */
export function reportFailure(e: CliError, io: Io) {
  const ctx = context.getStore()!
  const code = e instanceof OutcomeUnknown ? 'outcome_unknown' : (e.code ?? 'failed')
  const end = ctx.argv.indexOf('--')
  const asked = (end < 0 ? ctx.argv : ctx.argv.slice(0, end)).some((s) => /^--json(=true)?$/i.test(s))
  const message = flat(e.message)
  if (ctx.json || asked) {
    const steps = nextSteps(e, code, ctx).map(flat)
    const { status, data } = e.details
    const error = { code, message, status, data, ...(steps.length ? { nextSteps: steps } : {}) }
    if (!e.printed) io.out(JSON.stringify({ ok: false, error }) + '\n')
    io.err(`error: ${flat(code)}: ${message}\n`)
  } else io.err([message, ...(e.details.nextSteps ?? []).map((s) => 'Next: ' + flat(s))].join('\n') + '\n')
  return isWaiting(e.code) ? 3 : 1
}

export function reportUsage(e: UsageError, io: Io, help?: string) {
  const ctx = context.getStore()!
  const { argv, command } = ctx
  const details = { ...e.details }
  let message = e.message
  if (!ctx.json && help) return io.err(help)
  if (!command && argv.length && !details.field) {
    const groups = Object.keys(CLI_RISK).map((k) => k.split(' ')[0]!)
    const group = groups.includes(argv[0]!)
    const got = argv[group ? 1 : 0]
    if (got) {
      const names = group
        ? Object.keys(CLI_RISK)
            .filter((k) => k.startsWith(argv[0] + ' '))
            .map((k) => k.split(' ')[1]!)
        : groups
      const { expected } = optionFix(got, [...new Set(names)])
      if (expected.length) {
        message += ' Expected ' + expected.join(' or ') + '.'
        Object.assign(details, { field: 'command', got, expected })
      }
    }
  }
  details.field ??= message.match(/--[\w-]+/)?.[0]
  if (ctx.json)
    io.out(
      JSON.stringify({
        error: {
          code: 'usage',
          message: flat(message),
          fixed: false,
          command: command ? 'pitter ' + command : 'pitter',
          ...details,
        },
      }) + '\n',
    )
  else io.err(flat(message) + '\n' + (details.hint ? 'hint: ' + details.hint + '\n' : ''))
}
