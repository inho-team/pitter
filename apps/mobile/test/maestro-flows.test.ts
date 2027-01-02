import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { expect, test } from 'vitest'
import { parse, parseAllDocuments } from 'yaml'
import { en } from '../src/i18n/text/en'
import { talks } from './fixture'

// Only qa-phone.yml has a device to run the flows. This finds on every pull request what would stop one before it
// reaches the app: a command Maestro does not have, a missing file, or a text the app no longer shows.

const FLOWS = join(import.meta.dirname, '../maestro')
const files = readdirSync(FLOWS, { recursive: true, encoding: 'utf8' })
const flows = files.filter((name) => name.endsWith('.yaml') && name !== 'config.yaml')

type Fields = Record<string, unknown>
const isFields = (value: unknown): value is Fields => typeof value === 'object' && value !== null

/** The commands used here with the fields each accepts. Add one from docs.maestro.dev when a flow needs it. */
const SELECTOR = ['text', 'retryTapIfNoChange', 'enabled', 'selected', 'index', 'below', 'above']
const COMMANDS: Record<string, readonly string[]> = {
  assertNotVisible: SELECTOR,
  assertVisible: SELECTOR,
  extendedWaitUntil: ['visible', 'notVisible', 'timeout'],
  inputText: [],
  launchApp: ['clearState', 'clearKeychain'],
  pressKey: [],
  runFlow: [],
  runScript: [],
  scrollUntilVisible: ['element', 'direction', 'timeout', 'centerElement'],
  takeScreenshot: [],
  tapOn: SELECTOR,
  waitForAnimationToEnd: [],
}

function readFlow(name: string) {
  const documents = parseAllDocuments(readFileSync(join(FLOWS, name), 'utf8'))
  if (!Array.isArray(documents)) throw new Error(`${name} is empty`)
  expect(documents.flatMap((one) => one.errors)).toEqual([])
  const [header, commands, ...rest] = documents.map((one): unknown => one.toJS())
  expect(rest).toEqual([])
  if (!isFields(header) || !Array.isArray(commands)) throw new Error(`${name} needs a header and a list of commands`)
  return {
    header,
    commands: commands.map((one: unknown): [string, unknown] => {
      if (typeof one === 'string') return [one, undefined]
      const [entry, ...more] = isFields(one) ? Object.entries(one) : []
      if (!entry || more.length) throw new Error(`${name} holds a command that is not one name: ${JSON.stringify(one)}`)
      return entry
    }),
  }
}

/** Every text selector in a command, however deep. */
function selectors(command: string, value: unknown): string[] {
  if (typeof value === 'string') return command in { tapOn: 1, assertVisible: 1, assertNotVisible: 1 } ? [value] : []
  if (!isFields(value)) return []
  return Object.entries(value).flatMap(([key, inner]) => {
    if (key === 'text') return [String(inner)]
    return ['element', 'visible', 'notVisible', 'below', 'above'].includes(key) ? selectors('tapOn', inner) : []
  })
}

const strings = (value: unknown): string[] =>
  typeof value === 'string' ? [value] : isFields(value) ? Object.values(value).flatMap(strings) : []
const english: Fields = en
/** The More screen reads a row as its title and its explanation. */
const moreRow = (title: string, help: string) => `${String(english[title])}, ${String(english[help])}`
const shown = [
  ...strings(english),
  ...strings(talks()),
  moreRow('tab.tickets', 'more.tickets'),
  moreRow('common.settings', 'more.settings'),
  // React Native shows this in a development build after a warning.
  'Open debugger to view warnings.',
]

test('there are flows', () => {
  expect(flows.length).toBeGreaterThan(3)
})

test.each(flows)('%s uses only known commands and files', (name) => {
  const { header, commands } = readFlow(name)
  expect(header.appId).toBe('dev.pitter.mobile')
  for (const [command, value] of commands) {
    expect(Object.keys(COMMANDS)).toContain(command)
    if (isFields(value)) expect(COMMANDS[command]).toEqual(expect.arrayContaining(Object.keys(value)))
    if (command === 'runFlow' || command === 'runScript')
      expect(existsSync(join(FLOWS, dirname(name), String(value)))).toBe(true)
  }
})

test.each(flows)('%s looks only for texts the app shows', (name) => {
  const { commands } = readFlow(name)
  const typed = commands.filter(([command]) => command === 'inputText').map(([, value]) => String(value))
  const missing = commands
    .flatMap(([command, value]) => selectors(command, value))
    // Maestro matches the whole text and ignores case.
    .filter((text) => ![...shown, ...typed].some((one) => new RegExp(`^(?:${text})$`, 'ims').test(one)))
  expect(missing).toEqual([])
})

test('every flow has its place in the order', () => {
  const config: unknown = parse(readFileSync(join(FLOWS, 'config.yaml'), 'utf8'))
  // The names are the only texts in the file.
  const names = flows.filter((name) => dirname(name) === '.').map((name) => readFlow(name).header.name)
  expect(strings(config).toSorted()).toEqual(names.toSorted())
})

test('the flows and the test server use the same ports', () => {
  const server = readFileSync(join(import.meta.dirname, '../scripts/fake-server.mts'), 'utf8')
  const [app, control] = ['FAKE_APP_PORT', 'FAKE_CONTROL_PORT'].map(
    (name) => new RegExp(`${name} \\?\\? (\\d+)`).exec(server)?.[1],
  )
  expect(readFileSync(join(FLOWS, 'shared/pair.yaml'), 'utf8')).toContain(`http://127.0.0.1:${app}\n`)
  expect(readFileSync(join(FLOWS, 'shared/pairing-code.js'), 'utf8')).toContain(`http://127.0.0.1:${control}/code`)
  expect(readFileSync(join(FLOWS, 'shared/admin-pin.js'), 'utf8')).toContain(`http://127.0.0.1:${control}/pin`)
  const pin = /pin: '(\d+)'/.exec(server)?.[1]
  expect(readFileSync(join(FLOWS, 'answer.yaml'), 'utf8')).toContain(`inputText: '${pin}'`)
})
