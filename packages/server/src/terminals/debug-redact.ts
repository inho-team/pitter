import { stripVTControlCharacters } from 'node:util'
import type { DebugFrame } from '@pitter/protocol'

const sensitive =
  /api[_-]?key|token|secret|password|passwd|authorization|cookie|credential|private[_-]?key|session[_-]?id|access[_-]?key/i
const assignment = new RegExp('(?:' + sensitive.source + ')[\\w.-]*["\']?\\s*(?:[:=]|\\s)\\s*.*', 'gi')

export function redact(text: string): string {
  return stripVTControlCharacters(text)
    .replace(/-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*/i, '[redacted]')
    .replace(assignment, '[redacted]')
    .replace(/\b(?:bearer|basic)\s+\S+/gi, '[redacted]')
    .replace(/\b(?:sk-|gh[pousr]_|github_pat_|xox[baprs]-|AKIA|eyJ)[\w.+/-]{8,}/g, '[redacted]')
    .replace(/(\b\w+:\/\/)[^\s/]+@/g, '$1[redacted]@')
    .replace(/(\b\w+:\/\/[^\s?#]+)[?#]\S*/g, '$1[redacted]')
}

export function safeFrames(frames: DebugFrame[]): DebugFrame[] {
  return frames.slice(0, 20).map(({ name, file, line, locals }) => ({
    name: redact(name).slice(0, 128),
    file,
    line,
    locals: Object.fromEntries(
      Object.entries(locals)
        .slice(0, 30)
        .map(([key, value]) => [
          redact(key).slice(0, 128),
          sensitive.test(key) ? '[redacted]' : redact(value).slice(0, 512),
        ]),
    ),
  }))
}
