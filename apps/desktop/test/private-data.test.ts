import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, onTestFinished, test } from 'vitest'
import { restrictFolder } from '../src/private-data.js'

const everyone = '*S-1-1-0'
const icacls = (...args: string[]) => execFileSync('icacls', args, { encoding: 'utf8', windowsHide: true })

/** Accounts that can open the path, as SIDs, because names depend on the display language. */
function accounts(path: string, dir: string) {
  const script =
    '(Get-Acl -LiteralPath $env:CHECK_PATH).GetAccessRules($true,$true,[Security.Principal.SecurityIdentifier])' +
    ' | ForEach-Object { $_.IdentityReference.Value } | Sort-Object -Unique'
  return execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
    cwd: dir,
    encoding: 'utf8',
    env: { ...process.env, CHECK_PATH: path },
    windowsHide: true,
  })
    .trim()
    .split(/\s+/)
}

test.skipIf(process.platform !== 'win32')(
  'on Windows other accounts lose access to the data folder and to old and new files in it',
  { timeout: 60_000 },
  async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pitter-private-'))
    onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
    const data = join(dir, 'data')
    mkdirSync(join(data, 'sub'), { recursive: true })
    const old = join(data, 'sub', 'old.db')
    writeFileSync(old, 'old')
    icacls(dir, '/grant', `${everyone}:(OI)(CI)(RX)`)
    expect(accounts(old, dir)).toContain('S-1-1-0')

    await restrictFolder(data)
    // The app does this at every start.
    await restrictFolder(data)
    const fresh = join(data, 'new.db')
    writeFileSync(fresh, 'new')
    for (const path of [data, old, fresh]) {
      const left = accounts(path, dir)
      expect(left).toHaveLength(3)
      expect(left).toEqual(expect.arrayContaining(['S-1-5-18', 'S-1-5-32-544']))
    }
    // The parent is not touched.
    expect(accounts(dir, dir)).toContain('S-1-1-0')
  },
)
