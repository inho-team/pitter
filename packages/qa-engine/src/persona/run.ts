import { existsSync } from 'node:fs'
import { mkdir, readdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Browser } from '@playwright/test'
import { readBundle, writeBundle } from '../bundle.js'
import type { QaManifest } from '../contract.js'
import { issueCandidates } from './candidates.js'
import type { PersonaDriver } from './driver.js'
import { runSession, type Session } from './loop.js'
import type { Persona } from './personas.js'
import { frictionFindings, frictionLog, goalResult, goalViewId, type GoalRun } from './report.js'
import { BrowserStage, newContext, type AppGoal } from './stage.js'
import { seeded } from './typos.js'

type Options = {
  browser: Browser
  persona: Persona
  goals: readonly AppGoal[]
  driver: PersonaDriver
  /** The bundle of this persona. It is emptied first. */
  dir: string
  target: QaManifest['target']
  seed?: number
}

const broken = (error: unknown): Session => ({
  steps: [],
  ending: { how: 'failed', reason: `The app did not open: ${error instanceof Error ? error.message : String(error)}` },
  exchanges: [],
  costUsd: 0,
})

async function runGoal(goal: AppGoal, { browser, persona, driver, dir, seed = 1 }: Options): Promise<GoalRun> {
  const theme = goal.theme ?? persona.theme
  const played = { goal: goal.id, wish: goal.wish, theme }
  const view = goalViewId(persona, played)
  const trace = `traces/${view}.zip`
  let pictures = 0
  const keep = async (picture: Buffer) => {
    const shot = `shots/${view}.${String(pictures++).padStart(2, '0')}.png`
    await writeFile(join(dir, shot), picture)
    return shot
  }
  const context = await newContext(browser, { ...persona, theme })
  try {
    await context.tracing.start({ snapshots: true })
    const opened = await BrowserStage.open(context, persona, goal, seeded(seed)).catch(broken)
    if (!(opened instanceof BrowserStage)) return { ...played, session: opened, faults: [] }
    const session = await runSession({ persona, wish: goal.wish, stage: opened, driver, keep })
    const last = session.steps.at(-1)?.after
    const measured = last ? await opened.faults() : []
    const steps = session.steps.map(({ did }) => did)
    const faults = measured.map((fault) => ({ ...fault, view, steps, shots: [last!] }))
    await context.tracing.stop({ path: join(dir, trace) })
    return { ...played, session, faults, trace }
  } finally {
    await context.close()
  }
}

/** Plays every goal of one persona, one after another, and writes its bundle, friction log and raw transcript. */
export async function runPersona(options: Options): Promise<GoalRun[]> {
  const { persona, goals, driver, dir, target } = options
  await rm(dir, { recursive: true, force: true })
  await mkdir(join(dir, 'shots'), { recursive: true })
  const startedAt = new Date().toISOString()
  const runs: GoalRun[] = []
  for (const goal of goals) runs.push(await runGoal(goal, options))

  const findings = runs.flatMap((run) => [
    ...frictionFindings(goalViewId(persona, run), run.goal, run.session),
    ...run.faults,
  ])
  await writeFile(join(dir, 'friction-log.md'), frictionLog(persona, driver.name, runs))
  await writeFile(join(dir, 'transcript.json'), `${JSON.stringify({ persona, driver: driver.name, runs }, null, 2)}\n`)
  const views = runs.map((run) => goalResult(persona, run))
  const finishedAt = new Date().toISOString()
  await writeBundle(dir, { version: 1, layer: 'L3', target, startedAt, finishedAt, views }, findings)
  return runs
}

/** Drafts issues from every persona bundle in a folder, also from earlier runs. Creates none. */
export async function writeCandidates(root: string): Promise<string> {
  const file = join(root, 'issue-candidates.md')
  const folders = (await readdir(root, { withFileTypes: true })).filter((entry) => entry.isDirectory())
  // The manifest is written last, so a folder without one is a run that was interrupted.
  const complete = folders.filter(({ name }) => existsSync(join(root, name, 'manifest.json')))
  const bundles = await Promise.all(
    complete.map(async ({ name }) => ({ persona: name, folder: name, ...(await readBundle(join(root, name))) })),
  )
  await writeFile(file, issueCandidates(bundles))
  return file
}
