import * as z from 'zod'
import { transcriptIssues } from './video-transcript.js'
import { missingSentenceAudio } from './video-audio.js'
import type { VideoCheck, VideoCheckRequest } from '@pitter/protocol'

/** Read the last line of engine output text as a JSON object. */
export function parseJson(text: string): Record<string, unknown> | undefined {
  try {
    const v: unknown = JSON.parse(text.trim().split('\n').at(-1) ?? '')
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined
  } catch {
    return undefined
  }
}

/** Collect valid diagnostics from an unknown engine response field v. */
export function issues(v: unknown): VideoCheck['errors'] {
  if (!Array.isArray(v)) return []
  return v.flatMap((i: unknown) => {
    if (!i || typeof i !== 'object') return []
    const o = i as Record<string, unknown>
    if (typeof o.message !== 'string') return []
    return [
      {
        code: typeof o.code === 'string' ? o.code : 'error',
        ...(typeof o.scene === 'number' ? { scene: o.scene } : {}),
        ...(typeof o.line === 'string' ? { line: o.line } : {}),
        message: o.message,
      },
    ]
  })
}

/** Text of a `--json` failure object, or standard error if there is none. */
export function failure(v: Record<string, unknown> | undefined, err: string): string {
  const said = issues(v?.errors)
    .map((i) => i.message)
    .join('\n')
  return said || err || 'The engine refused the request.'
}

export function checkResult(q: VideoCheckRequest, report: Record<string, unknown>): VideoCheck {
  // An episode being written can have its structure checked without WAVs. Only the detailed check for rendering blocks on them.
  const missing =
    q.deep && (report.audio === 'none' || report.audio === 'partial')
      ? missingSentenceAudio(q.episode, q.audio)
      : undefined
  const spans = z.array(z.tuple([z.number().nonnegative(), z.number().positive()])).safeParse(report.scene_spans)
  const errors = issues(report.errors)
  const warnings = issues(report.warnings)
  if (q.deep && report.audio === 'ok') warnings.push(...transcriptIssues(q.episode, q.audio))
  if (missing) {
    const issue = errors.find((i) => i.code === 'missing_audio')
    if (issue) issue.message = missing
    else errors.push({ code: 'missing_audio', message: missing })
  }
  return {
    ok: report.ok === true && !missing,
    ...(spans.success ? { spans: spans.data } : {}),
    ...(typeof report.lines === 'number' ? { lines: report.lines } : {}),
    ...(typeof report.scenes === 'number' ? { scenes: report.scenes } : {}),
    ...(report.audio === 'ok' || report.audio === 'none' || report.audio === 'partial' ? { audio: report.audio } : {}),
    ...(typeof report.total_secs === 'number' ? { totalSecs: report.total_secs } : {}),
    errors,
    warnings: missing ? warnings.filter((i) => i.code !== 'no_audio') : warnings,
  }
}
