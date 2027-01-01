import { viewId, type QaNewFinding, type QaView } from '../contract.js'
import { pageSize, type Persona } from './personas.js'
import type { Session, Step } from './loop.js'

/** One goal of one persona, with everything seen on the way. */
export type GoalRun = {
  goal: string
  wish: string
  /** The theme it was played in. */
  theme: Persona['theme']
  session: Session
  faults: QaNewFinding[]
  trace?: string
}

type Played = Pick<GoalRun, 'goal' | 'theme'>
export const goalView = (
  persona: Persona,
  { goal, theme }: Played,
): Pick<QaView, 'screen' | 'size' | 'theme' | 'lang'> => ({
  // The goal is the screen, so several goals of one persona and the same goal of several personas stay apart.
  screen: goal,
  size: pageSize(persona),
  theme,
  lang: persona.lang,
})

const SEVERITY = ['P3', 'P3', 'P2', 'P2'] as const
const isTrouble = ({ reflection }: Step) => !reflection.asExpected || reflection.frustration > 0
const said = ({ reflection: { saw, comment } }: Step) => [saw, comment].filter(Boolean).join(' ')
const done = (steps: readonly Step[]) =>
  steps.map(({ did, mistyped }) => (mistyped ? `${did} It became "${mistyped}".` : did))

type Problem = Pick<QaNewFinding, 'rule' | 'expected' | 'actual' | 'severity'>

/** The end of a session as a problem, if the objective check and the persona do not agree that all went well. */
function endingProblem({ ending, reachedAt }: Session): Problem | undefined {
  if (ending.how === 'failed') return undefined
  const actual = `${ending.how}: ${ending.summary}`
  if (reachedAt === undefined && ending.how === 'finished')
    return {
      rule: 'false-success',
      severity: 'P1',
      expected: 'The persona can tell that the goal is not reached',
      actual,
    }
  if (reachedAt === undefined)
    return { rule: 'goal-not-reached', severity: 'P1', expected: 'The persona reaches the goal', actual }
  if (ending.how !== 'finished')
    return {
      rule: 'success-unnoticed',
      severity: 'P2',
      expected: 'The persona notices that the goal is reached',
      actual,
    }
  return undefined
}

/** Joins complaints about the same place, so that none of the words are lost when a bundle keeps one finding for each. */
function joinSame(findings: readonly QaNewFinding[]): QaNewFinding[] {
  const joined = new Map<string, QaNewFinding>()
  for (const finding of findings) {
    const known = joined.get(finding.where)
    if (!known) joined.set(finding.where, finding)
    else
      joined.set(finding.where, {
        ...finding,
        severity: finding.severity < known.severity ? finding.severity : known.severity,
        expected: `${known.expected}\n${finding.expected}`,
        actual: `${known.actual}\n${finding.actual}`,
        shots: [...new Set([...known.shots, ...finding.shots])],
      })
  }
  return [...joined.values()]
}

/** Everything the persona complained about. The words are the model's and need a human to confirm them. */
export function frictionFindings(view: string, goal: string, session: Session): QaNewFinding[] {
  const { steps } = session
  const found = joinSame(
    steps.flatMap((step, i): QaNewFinding[] => {
      if (!isTrouble(step)) return []
      const { expected, before, after, reflection } = step
      const where = step.anywhere ? `${step.where} in ${goal}` : step.where
      const severity = SEVERITY[reflection.frustration]!
      const shots = [...(before ? [before] : []), after]
      const way = done(steps.slice(0, i + 1))
      return [
        { view, category: 'ux', rule: 'friction', severity, where, steps: way, expected, actual: said(step), shots },
      ]
    }),
  )
  const problem = endingProblem(session)
  const last = steps.at(-1)
  if (problem && last)
    found.push({ view, category: 'ux', where: `goal ${goal}`, steps: done(steps), shots: [last.after], ...problem })
  return found
}

/** Text of a model or a page in Markdown. It must not turn into markup, a mention or a link when someone pastes it. */
export const plain = (text: string) =>
  text
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[\\`*_<>[\]#|~]/g, '\\$&')
    .replaceAll('@', '@\u200b')
const link = (shot: string | undefined, name: string) => (shot ? `[${name}](${shot})` : '')

function stepLines(step: Step, number: number): string {
  const { reflection, did, result, expected, before, after, mistyped, error } = step
  const pictures = [link(before, 'before'), link(after, 'after')].filter(Boolean).join(', ')
  return [
    `${number}. ${plain(did)} ${plain(result)} (${pictures})`,
    `   - Expected: ${plain(expected)}`,
    `   - Saw: ${plain(reflection.saw)}`,
    `   - ${reflection.asExpected ? 'As expected' : '**Not as expected**'}, frustration ${reflection.frustration} of 3`,
    reflection.comment && `   - Said: ${plain(reflection.comment)}`,
    mistyped && `   - The harness mistyped it as: ${plain(mistyped)}`,
    error && `   - The action failed: ${plain(error)}`,
  ]
    .filter(Boolean)
    .join('\n')
}

function goalSection({ goal, wish, session, faults }: GoalRun): string {
  const { ending, steps, reachedAt } = session
  const trouble = steps.flatMap((step, i) =>
    isTrouble(step) ? [`- Step ${i}, ${plain(step.where)}: ${plain(said(step))} (${link(step.after, 'picture')})`] : [],
  )
  const verdict =
    reachedAt === undefined ? 'The success check never held.' : `The success check held after step ${reachedAt}.`
  return [
    `## ${goal}`,
    `Wish: ${plain(wish)}`,
    ending.how === 'failed'
      ? `**This goal could not be judged:** ${plain(ending.reason)}`
      : `Ended as **${ending.how}** after ${steps.length - 1} steps. ${verdict}\n\n> ${plain(ending.summary)}`,
    `### Where it hesitated or gave up\n\n${trouble.join('\n') || 'Nowhere.'}`,
    `### Every step\n\nStep 0 is the first look.\n\n${steps.map(stepLines).join('\n') || 'None.'}`,
    `### Measured by the harness\n\n${
      faults.map(({ rule, where, actual }) => `- ${plain(rule)} at ${plain(where)}: ${plain(actual)}`).join('\n') ||
      'Nothing.'
    }`,
  ].join('\n\n')
}

/** The whole session in the persona's words. No comment is shortened or left out. */
export function frictionLog(persona: Persona, driver: string, runs: readonly GoalRun[]): string {
  const { window, zoom, input, network, typoRate } = persona
  const cost = runs.reduce((sum, { session }) => sum + session.costUsd, 0)
  const conditions = [
    `${window.width}×${window.height} window`,
    `${Math.round(zoom * 100)}% zoom`,
    `${input} only`,
    `${[...new Set(runs.map(({ theme }) => theme))].join(' and ')} theme`,
    network ? `${network.downKbps} kbit/s with ${network.latencyMs} ms delay` : 'full network speed',
    `${Math.round(typoRate * 100)}% typos`,
  ]
  return `${[
    `# Friction log of ${persona.id}`,
    `An AI model played this person. Its comments are leads, not confirmed problems.`,
    `- Conditions set by the harness: ${conditions.join(', ')}\n- Model: ${driver}\n- Cost reported by the model: $${cost.toFixed(2)}`,
    ...runs.map(goalSection),
  ].join('\n\n')}\n`
}

/** The contract view of a goal. */
export function goalResult(persona: Persona, run: GoalRun): QaView {
  const { session, trace } = run
  const { ending, steps } = session
  return {
    ...goalView(persona, run),
    steps: steps.flatMap(({ replay }) => (replay ? [replay] : [])),
    result: ending.how === 'failed' ? { state: 'failed', reason: ending.reason } : { state: 'checked' },
    shots: [...new Set(steps.map(({ after }) => after))],
    ...(trace ? { trace } : {}),
  }
}

export const goalViewId = (persona: Persona, played: Played) => viewId(goalView(persona, played))
