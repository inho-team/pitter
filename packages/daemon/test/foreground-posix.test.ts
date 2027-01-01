import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { readLinuxForeground, readMacForeground } from '../src/foreground-posix.js'

const posix = process.platform === 'linux' || process.platform === 'darwin'
const readForeground = process.platform === 'darwin' ? readMacForeground : readLinuxForeground

test.runIf(posix)('tracks a quiet foreground job and a shell returning to its prompt on a real PTY', async () => {
  const { spawn } = await import('node-pty')
  const dir = await mkdtemp(join(tmpdir(), 'pitter-foreground-'))
  const shell = spawn('/bin/bash', ['--noprofile', '--norc', '-i'], {
    cwd: dir,
    env: { PATH: process.env.PATH, TERM: 'xterm', PS1: '$ ' },
  })
  // Quote the Node path and inline source for the fixture shell.
  const quote = (value: string) => "'" + value.replaceAll("'", "'\\''") + "'"
  const script = 'setTimeout(() => {}, 12000)'
  try {
    const cwd = await realpath(dir)
    await expect
      .poll(() => readForeground(shell.pid), { timeout: 5000 })
      .toMatchObject({
        pid: shell.pid,
        cwd,
      })

    shell.write(`${quote(process.execPath)} -e ${quote(script)} -- 'one argument' '' end\r`)
    await expect
      .poll(async () => (await readForeground(shell.pid))?.argv.slice(-3), { timeout: 5000 })
      .toEqual(['one argument', '', 'end'])

    shell.write('\x03')
    await expect
      .poll(() => readForeground(shell.pid), { timeout: 5000 })
      .toMatchObject({
        pid: shell.pid,
        cwd,
      })
  } finally {
    shell.kill()
    await rm(dir, { recursive: true, force: true })
  }
})
