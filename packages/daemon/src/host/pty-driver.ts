import { join } from 'node:path'
import { spawn } from 'node-pty'
import { runPtyDriver } from './pty-driver-runtime.js'

function createJob() {
  const { Job } = require(join(__dirname, '../prebuilds', `win32-${process.arch}`, 'win-job.node'))
  return new Job({ killOnClose: true, allowBreakaway: false })
}

runPtyDriver({
  stdin: process.stdin,
  stdout: process.stdout,
  exit: (code) => process.exit(code),
  spawn,
  createJob: process.platform === 'win32' ? createJob : undefined,
})
