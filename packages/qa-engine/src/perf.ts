import { readFileSync } from 'node:fs'
import type { Frame, Page } from '@playwright/test'
import type { QaCheckFinding } from './contract.js'

/**
 * In milliseconds: `lcp`, `inp`, `longestTask`, `blocked` (the part of all long tasks above 50 ms) and `longestFrame`.
 * `cls` has no unit and `dropped` is a percentage of frames.
 */
export type Metric = 'lcp' | 'cls' | 'inp' | 'longestTask' | 'blocked' | 'dropped' | 'longestFrame'
export type Metrics = Partial<Record<Metric, number>>

type Recorded = { lcp?: number; cls?: number; inp?: number; tasks: number[] }
type Recording = { qaVitals?: Recorded }
type Report = (report: (metric: { value: number }) => void, options: object) => void

/** Runs in the page, next to the web-vitals library. */
function record(library: { onLCP: Report; onCLS: Report; onINP: Report }) {
  const seen: Recorded = { tasks: [] }
  Object.assign(window, { qaVitals: seen })
  const every = { reportAllChanges: true, durationThreshold: 16 }
  library.onLCP(({ value }) => (seen.lcp = value), every)
  library.onCLS(({ value }) => (seen.cls = value), every)
  library.onINP(({ value }) => (seen.inp = value), every)
  new PerformanceObserver((list) => {
    for (const { duration } of list.getEntries()) seen.tasks.push(duration)
  }).observe({ type: 'longtask', buffered: true })
}

/** Measures every frame of the page by itself. Call it before the page opens. */
export async function watchVitals(page: Page): Promise<void> {
  const library = readFileSync(new URL('web-vitals.iife.js', import.meta.resolve('web-vitals')), 'utf8')
  await page.addInitScript({ content: `${library}\n;(${record})(webVitals)` })
}

/**
 * `lcp`, `cls` and `inp` count from the opening of the frame, and long tasks from the last call. A value that the browser
 * has not reported is left out.
 */
export async function readVitals(frame: Frame): Promise<Metrics> {
  const recorded = await frame.evaluate(async () => {
    // Both the library and the observer hand over their entries in a later task.
    await new Promise((resolve) => setTimeout(resolve, 200))
    const { qaVitals } = window as Window & Recording
    return qaVitals && { ...qaVitals, tasks: qaVitals.tasks.splice(0) }
  })
  if (!recorded) throw new Error('Call watchVitals before the page opens')
  const { tasks, ...vitals } = recorded
  return {
    ...vitals,
    longestTask: Math.max(0, ...tasks),
    blocked: tasks.reduce((sum, duration) => sum + duration - 50, 0),
  }
}

/** Counts the frames that a 60 Hz screen would have missed while `action` runs. */
export async function measureFrames(frame: Frame, action: () => Promise<void>): Promise<Metrics> {
  const recording = await frame.evaluateHandle(() => {
    const state = { times: [] as number[], stop: false }
    const next = (time: number) => {
      state.times.push(time)
      if (!state.stop) requestAnimationFrame(next)
    }
    requestAnimationFrame(next)
    return state
  })
  await action()
  const times = await recording.evaluate((state) => {
    state.stop = true
    return state.times
  })
  if (times.length < 2) throw new Error('No frames were drawn while measuring')
  const gaps = times.slice(1).map((time, n) => time - times[n]!)
  const wanted = gaps.reduce((sum, gap) => sum + Math.max(1, Math.round(gap / (1000 / 60))), 0)
  return { dropped: (100 * (wanted - gaps.length)) / wanted, longestFrame: Math.max(...gaps) }
}

/** The middle value of each metric. Every run must have reported the same metrics. */
export function medians(runs: readonly Metrics[]): Metrics {
  const names = Object.keys(runs[0] ?? {}) as Metric[]
  return Object.fromEntries(
    names.map((name) => {
      const values = runs.map((run) => {
        const value = run[name]
        if (value === undefined) throw new Error(`A run did not report ${name}`)
        return value
      })
      values.sort((a, b) => a - b)
      const half = values.length >> 1
      return [name, values.length % 2 ? values[half]! : (values[half - 1]! + values[half]!) / 2]
    }),
  )
}

/** A budgeted metric that was not measured is an error, because it would pass unnoticed. */
export const checkBudget = (measured: Metrics, budget: Metrics, where: string): QaCheckFinding[] =>
  (Object.entries(budget) as [Metric, number][]).flatMap(([metric, limit]) => {
    const value = measured[metric]
    if (value === undefined) throw new Error(`${where} did not measure ${metric}`)
    if (value <= limit) return []
    return [
      {
        severity: 'P2',
        category: 'perf',
        rule: metric,
        where,
        expected: `At most ${limit}`,
        actual: String(Math.round(value * 1000) / 1000),
      },
    ]
  })
