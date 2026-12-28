import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { commit } from './orca-source.mjs'

export function verifyTarget(home, expected, host) {
  if (!expected || host !== 'macbook') throw new Error('Configure the isolated test Mac first.')
  const revision = readFileSync(join(home, 'orca-commit'), 'utf8').trim()
  if (revision !== commit) throw new Error('Refresh the test Mac image to the pinned Orca revision.')
  let hosts
  try {
    hosts = JSON.parse(readFileSync(join(home, 'conformance-hosts.json'), 'utf8'))
  } catch {
    throw new Error('Pair the isolated test Mac before running conformance.')
  }
  if (Object.keys(hosts).length !== 1 || hosts[host]?.deviceId !== expected) {
    throw new Error('Only the approved conformance device may be paired.')
  }
}

// Do not publish failure messages, absolute paths, terminal output or pairing details.
export function summary(results) {
  if (!results.testResults.length) throw new Error('No conformance files ran')
  const lines = ['## Orca conformance', '']
  for (const file of results.testResults) {
    const name = file.name.split(/[\\/]/).at(-1)
    if (!/^[\w.-]+\.test\.ts$/.test(name)) throw new Error('Unexpected test filename')
    const passed = file.assertionResults.filter((t) => t.status === 'passed').length
    const failed = file.assertionResults.filter((t) => t.status === 'failed').length
    const other = file.assertionResults.length - passed - failed
    const state = file.status === 'passed' ? 'pass' : 'check'
    lines.push(`- \`${name}\` (${state}) ${passed} passed, ${failed} failed, ${other} skipped or pending`)
  }
  return lines.join('\n')
}

if (fileURLToPath(import.meta.url) === process.argv[1]) {
  const [mode, file] = process.argv.slice(2)
  if (mode === 'verify') {
    verifyTarget(process.env.PITTER_DEV_HOME, process.env.EXPECTED_DEVICE, process.env.PITTER_CONFORMANCE_HOST)
  } else if (mode === 'report') {
    if (!existsSync(file)) {
      console.log('No conformance results. Check runner provisioning and the first failed step.')
      process.exitCode = 1
    } else {
      try {
        console.log(summary(JSON.parse(readFileSync(file, 'utf8'))))
      } catch {
        console.log('Could not read the conformance report. Inspect the isolated runner.')
        process.exitCode = 1
      }
    }
  } else throw new Error('Choose verify or report')
}
