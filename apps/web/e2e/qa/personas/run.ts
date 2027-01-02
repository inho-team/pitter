import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { parseArgs } from 'node:util'
import { chromium } from '@playwright/test'
import { claudeDriver, PERSONAS, runPersona, writeCandidates } from '@pitter/qa-engine'
import { PERSONA_BUNDLES } from '../paths.js'
import { goalsOf } from './goals.js'

// Findings never change the exit code. Only a run in which no goal could be judged fails.

const { values } = parseArgs({
  // pnpm passes the `--` on.
  args: process.argv.slice(2).filter((arg) => arg !== '--'),
  options: {
    persona: { type: 'string', multiple: true },
    model: { type: 'string', default: 'sonnet' },
    effort: { type: 'string', default: 'medium' },
    seed: { type: 'string', default: '1' },
  },
})

const url = process.env.PITTER_DEMO_URL
if (!url) throw new Error('Set PITTER_DEMO_URL to the static demo URL.')
const ids = values.persona ?? PERSONAS.map(({ id }) => id)
const personas = ids.map((id) => {
  const found = PERSONAS.find((persona) => persona.id === id)
  if (!found) throw new Error(`Unknown persona ${id}. Choose from ${PERSONAS.map((persona) => persona.id).join(', ')}.`)
  return found
})
const seed = Number(values.seed)
if (!Number.isInteger(seed)) throw new Error('--seed must be a whole number')

const commit = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
const { version } = JSON.parse(readFileSync(new URL('../../../../../version.json', import.meta.url), 'utf8'))
const target = { url, commit, appVersion: version }

const driver = claudeDriver({ model: values.model, effort: values.effort })
const browser = await chromium.launch()
let judged = 0
try {
  for (const persona of personas) {
    const goals = goalsOf(persona, url)
    const dir = `${PERSONA_BUNDLES}/${persona.id}`
    console.log(`${persona.id}: ${goals.length} goals with ${driver.name}`)
    for (const { goal, session } of await runPersona({ browser, persona, goals, driver, dir, target, seed })) {
      const { ending, steps, reachedAt, costUsd } = session
      if (ending.how !== 'failed') judged++
      const end = ending.how === 'failed' ? `could not be judged: ${ending.reason}` : ending.how
      const check = reachedAt === undefined ? 'goal not reached' : `goal reached at step ${reachedAt}`
      console.log(`  ${goal}: ${end}, ${check}, ${steps.length} looks, $${costUsd.toFixed(2)}`)
    }
    console.log(`  Evidence bundle: ${dir}`)
  }
} finally {
  await browser.close()
}
console.log(`Issue candidates: ${await writeCandidates(PERSONA_BUNDLES)}`)
if (!judged) {
  console.error('No goal could be judged.')
  process.exitCode = 1
}
