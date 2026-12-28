import { SaxesParser } from 'saxes'
import { GameTestResult, type GameTestPlatform } from '@pitter/protocol'
import { clean } from './log-parser.js'
export function report(xml: string, platform: GameTestPlatform, reportXml: string, durationMs: number) {
  return GameTestResult.parse({ platform, reportXml, durationMs, ...readTests(xml) })
}

const summary = GameTestResult.pick({ passed: true, failed: true, skipped: true, failures: true })
export function readTests(xml: string) {
  const parser = new SaxesParser()
  let totals: Record<string, string> | undefined
  const failures: GameTestResult['failures'] = []
  let current: GameTestResult['failures'][number] | undefined
  let message = false
  parser.on('doctype', () => {
    throw new Error('Unexpected document type.')
  })
  parser.on('opentag', ({ name, attributes }) => {
    if (name === 'test-run') totals = attributes
    if (name === 'test-case' && attributes.result === 'Failed')
      current = { name: clean(attributes.fullname ?? attributes.name ?? '').slice(0, 512), message: '' }
    if (name === 'message') message = true
  })
  const append = (text: string) => {
    if (current && message) current.message += text
  }
  parser.on('text', append)
  parser.on('cdata', append)
  parser.on('closetag', ({ name }) => {
    if (name === 'message') message = false
    if (name === 'test-case' && current) {
      if (failures.length < 100) failures.push({ ...current, message: clean(current.message).slice(0, 4000) })
      current = undefined
    }
  })
  parser.write(xml).close()
  if (!totals) throw new Error('Missing NUnit results.')
  return summary.parse({
    passed: Number(totals.passed),
    failed: Number(totals.failed),
    skipped: Number(totals.skipped ?? 0) + Number(totals.inconclusive ?? 0),
    failures,
  })
}
