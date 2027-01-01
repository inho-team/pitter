import type { CaptureStep } from '@pitter/protocol'
import type * as z from 'zod'
import { nextReply, SummaryReply, type HandAction, type NextReply, type Reflection } from './actions.js'
import type { Memory, PersonaDriver, Turn } from './driver.js'
import type { Persona } from './personas.js'

export type Screen = { elements: string; picture: Buffer }
/** What the harness did, in words. The persona reads `did` and `result`. */
export type Act = {
  did: string
  result: string
  /** The element acted on, without anything that changes between runs. Names the problem in a finding. */
  where: string
  /** Not about one element, so the same words in another goal are another problem. */
  anywhere?: true
  /** The same action for a script, if it can be written as one. */
  replay?: CaptureStep
  /** What went into the field, if the harness mistyped. */
  mistyped?: string
  /** Technical reason for a failed action. Never shown to the model. */
  error?: string
}
/** The browser side of a session. */
export interface Stage {
  look(): Promise<Screen>
  act(action: HandAction): Promise<Act>
  /** The objective check of the goal. The model never hears about it. */
  reached(): Promise<boolean>
}

export type Step = Act & { expected: string; before: string | undefined; after: string; reflection: Reflection }
/** One question to the model, as evidence. */
export type Exchange = { sent?: string; reply?: unknown; problem?: string }
export type Ending =
  | { how: 'finished' | 'gave up' | 'out of patience' | 'out of steps' | 'out of time'; summary: string }
  | { how: 'failed'; reason: string }

export type Session = {
  /** The first one is the look at the opened screen. */
  steps: Step[]
  ending: Ending
  /** The step after which the objective check first held. */
  reachedAt?: number
  exchanges: Exchange[]
  costUsd: number
}

type Options = {
  persona: Persona
  wish: string
  stage: Stage
  driver: PersonaDriver
  /** Stores a picture and returns its path in the bundle. */
  keep(picture: Buffer): Promise<string>
  now?: () => number
}

const OPENED: Act & { expected: string } = {
  did: 'The app was opened.',
  result: '',
  where: 'first screen',
  anywhere: true,
  expected: 'A first screen that shows me where to begin.',
}

/** Asks once and, if the reply cannot be used, once more. A second bad reply ends the session as failed. */
async function ask<T>(driver: PersonaDriver, turn: Turn, schema: z.ZodType<T>, log: Session): Promise<T> {
  let problem: string | undefined
  for (let attempt = 0; attempt < 2; attempt++) {
    const exchange: Exchange = {}
    log.exchanges.push(exchange)
    try {
      const { reply, sent, costUsd = 0 } = await driver.decide(problem ? { ...turn, problem } : turn)
      Object.assign(exchange, { sent, reply })
      log.costUsd += costUsd
      return schema.parse(reply)
    } catch (error) {
      problem = (error instanceof Error ? error.message : String(error)).slice(0, 3000)
      exchange.problem = problem
    }
  }
  throw new Error(`No usable reply from the model after one retry: ${problem}`)
}

const patienceUsed = (steps: readonly Step[]) => steps.reduce((sum, step) => sum + step.reflection.frustration, 0)

/** Plan, act, compare: each reply first judges the last step and then plans the next one. */
async function play({ persona, wish, stage, driver, keep, now = Date.now }: Options, log: Session): Promise<Ending> {
  const { limits, input, character } = persona
  const until = now() + limits.minutes * 60_000
  const before: Memory[] = []
  let latest = OPENED
  let previous: string | undefined

  function limitHit() {
    if (patienceUsed(log.steps) >= limits.patience) return 'out of patience'
    if (log.steps.length > limits.steps) return 'out of steps'
    return now() >= until ? 'out of time' : undefined
  }
  for (;;) {
    const screen = await stage.look()
    const after = await keep(screen.picture)
    if (log.reachedAt === undefined && (await stage.reached())) log.reachedAt = log.steps.length
    const { expected, did, result } = latest
    const turn: Turn = {
      character,
      wish,
      input,
      before: [...before],
      latest: { expected, did, result },
      screen,
      ask: 'next',
    }

    const { last, next }: NextReply = await ask(driver, turn, nextReply(input), log)
    log.steps.push({ ...latest, before: previous, after, reflection: last })
    before.push({ expected, did, result, saw: [last.saw, last.comment].filter(Boolean).join(' ') })
    if (next.do === 'finish') return { how: 'finished', summary: next.summary }
    if (next.do === 'giveUp') return { how: 'gave up', summary: next.summary }

    const how = limitHit()
    if (how) {
      const { summary } = await ask(driver, { ...turn, before, ask: 'summary' }, SummaryReply, log)
      return { how, summary }
    }
    latest = { ...(await stage.act(next)), expected: next.expect }
    previous = after
  }
}

/** Never throws: a session that breaks is kept as failed, with the steps up to there. */
export async function runSession(options: Options): Promise<Session> {
  const session: Session = { steps: [], ending: { how: 'failed', reason: 'Not started' }, exchanges: [], costUsd: 0 }
  try {
    session.ending = await play(options, session)
  } catch (error) {
    session.ending = { how: 'failed', reason: error instanceof Error ? error.message : String(error) }
  }
  return session
}
