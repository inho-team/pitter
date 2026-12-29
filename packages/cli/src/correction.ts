import { AsyncLocalStorage } from 'node:async_hooks'
import type { ParseArgsConfig } from 'node:util'
import { CLI_RISK, cliRisk, flat, noControl, optionFix, protectedField, type CliRisk } from '@pitter/protocol'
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
