import { mkdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { findPromotion, readBundle, regressionTest, type Opening, type QaView } from '@pitter/qa-engine'
import { format, resolveConfig } from 'prettier'
import { scenarios } from '../../src/demo/scenarios.js'
import { REGRESSIONS } from './paths.js'
import { views } from './screens.js'

const ISSUES = 'https://github.com/inho-team/pitter/issues'
/** Every screen of the app has one of these, in both languages. */
const ANY_SCREEN = 'loc=css:.kr, [data-offline]'
const USAGE =
  'Usage: pnpm --filter @pitter/web qa:promote -- --bundle <folder> --finding <fingerprint> --issue <number> [--scenario <key>]'

/** Finds the demo scenario of a view. Screens of the gate know theirs. Any other view must name one. */
export function openingOf({ screen, size, theme, lang }: QaView, scenario?: string): Opening {
  const sameSize = views.filter((view) => view.size.width === size.width && view.size.height === size.height)
  const model = sameSize[0]
  if (!model) throw new Error(`The demo cannot show a ${size.width}x${size.height} screen`)
  const known = scenario ? undefined : sameSize.find((view) => view.screen === screen)
  const key = scenario ?? known?.query.scenario ?? screen
  const keys = scenarios.map((one) => one.key)
  if (!keys.includes(key))
    throw new Error(`${key} is not a demo scenario. Add --scenario with one of: ${keys.join(', ')}`)
  return {
    query: { ...model.query, scenario: key, theme, lang },
    // What the gate waits for is worded in its own language.
    ready: known?.lang === lang ? known.ready : ANY_SCREEN,
  }
}

type Request = { bundle: string; finding: string; issue: number; scenario?: string | undefined; out?: string }

export async function promote({ bundle, finding, issue, scenario, out = REGRESSIONS }: Request) {
  const found = findPromotion(await readBundle(bundle), finding)
  const test = regressionTest(found, openingOf(found.view, scenario), { number: issue, url: `${ISSUES}/${issue}` })
  const path = join(out, test.file)
  const source = await format(test.source, { ...(await resolveConfig(import.meta.filename)), filepath: path })
  await mkdir(out, { recursive: true })
  await writeFile(path, source, { flag: 'wx' }).catch((error: NodeJS.ErrnoException) => {
    throw error.code === 'EEXIST' ? new Error(`${path} already exists. Edit it, or delete it first.`) : error
  })
  return { path, finished: test.finished }
}

if (import.meta.main) {
  const { values } = parseArgs({
    // pnpm passes its own separator on.
    args: process.argv.slice(2).filter((arg) => arg !== '--'),
    options: {
      bundle: { type: 'string' },
      finding: { type: 'string' },
      issue: { type: 'string' },
      scenario: { type: 'string' },
    },
  })
  const { bundle, finding, scenario, issue = '' } = values
  if (!bundle || !finding || !/^[1-9]\d*$/.test(issue)) throw new Error(USAGE)
  // pnpm runs scripts in the package folder, but a person writes paths relative to their own.
  const folder = resolve(process.env.INIT_CWD ?? '.', bundle)
  const { path, finished } = await promote({ bundle: folder, finding, issue: Number(issue), scenario })
  console.log(`Wrote ${path}`)
  console.log(
    finished
      ? 'Run it against the version with the defect, where it must fail, and then against the fix.'
      : 'It fails until you write its assertion.',
  )
}
