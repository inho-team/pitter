import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { SessionLog } from '../src/session-log.js'
import {
  cleanup,
  ENTER,
  isAlive,
  printLine,
  sleep,
  spawnDriver,
  testDir,
  waitFor,
  win,
  type Driver,
} from './helpers.js'
import { count, counter, flood, letItRun, numbers, screenStart, shellReady, whileAway } from './scenario.js'

type OnFinished = (fn: () => Promise<void>) => void

async function setup(onFinished: OnFinished) {
  const dir = testDir()
  const drivers: Driver[] = []
  onFinished(async () => {
    for (const d of drivers) await d.kill()
    await cleanup(dir)
  })
  const start = async () => {
    const d = await spawnDriver(dir)
    drivers.push(d)
    return d
  }
  const a = await start()
  const s = await a.create({ cwd: dir })
  return { dir, start, a, s, sessionFile: join(dir, 'sessions', s.id, 'session.json') }
}

const expectConsecutive = (list: number[]) => expect(list).toEqual(list.map((_, i) => list[0]! + i))

/** There is no telling when PowerShell sends the title, so it may differ from creation time. */
const anyTitle = expect.any(String)

const ready = (d: Driver, id: string) =>
  shellReady(
    (text) => d.write(id, text),
    () => d.text(id),
  )

async function works(d: Driver, id: string) {
  await d.write(id, printLine('back', '-42'))
  await waitFor(async () => expect(await d.text(id)).toContain('back-42'))
}

test('reattaches to the same shell even after the daemon is killed', async ({ onTestFinished }) => {
  const { dir, start, a, s } = await setup(onTestFinished)
  await a.write(s.id, whileAway(printLine('한글', '-42').trimEnd()))
  expect(await a.text(s.id)).not.toContain('한글-42')
  await a.kill()
  await letItRun(dir)
  const b = await start()
  expect(await b.list()).toEqual([expect.objectContaining({ ...s, title: anyTitle, gap: false })])
  expect(count(await b.text(s.id), '한글-42')).toBe(1)
  await works(b, s.id)
})

test('output over 1 MiB is kept without a gap if within 4 MiB', async ({ onTestFinished }) => {
  const { dir, start, a, s } = await setup(onTestFinished)
  await a.write(s.id, whileAway(flood(200_000)))
  await a.kill()
  await letItRun(dir)
  const b = await start()
  await waitFor(async () => expect(await b.text(s.id)).toContain('n200000.'))
  const seen = numbers(await b.text(s.id))
  expectConsecutive(seen)
  expect(seen.length).toBeGreaterThan(4900)
  expect((await b.list())[0]).toMatchObject({ alive: true, gap: false })
  await works(b, s.id)
})

test('over 4 MiB, keeps the latest output and reports that some is missing', async ({ onTestFinished }) => {
  const { dir, start, a, s } = await setup(onTestFinished)
  await a.write(s.id, whileAway(flood(700_000)))
  await a.kill()
  await letItRun(dir)
  const b = await start()
  await waitFor(async () => expect(await b.text(s.id)).toContain('n700000.'))
  expect((await b.list())[0]).toMatchObject({ alive: true, gap: true })
  await works(b, s.id)
  // The mark that output is missing remains even if the daemon dies again.
  await b.kill()
  const c = await start()
  expect((await c.list())[0]).toMatchObject({ alive: true, gap: true })
})

for (const when of ['before', 'after']) {
  test(`a shell that exits ${when} reattachment gives its last output and exit code`, async ({ onTestFinished }) => {
    const { dir, start, a, s } = await setup(onTestFinished)
    const hold = win
      ? 'while(!(Test-Path finish)){Start-Sleep -Milliseconds 20}'
      : 'while [ ! -e finish ]; do sleep 0.02; done'
    const print = whileAway(printLine('last', '-42').trimEnd()).trimEnd()
    await a.write(s.id, `${print}; ${when === 'after' ? hold + '; ' : ''}exit 9${ENTER}`)
    await a.kill()
    writeFileSync(join(dir, 'go'), '')
    // The done file precedes exit 9. It proves the output was produced, not that the shell exited.
    await waitFor(() => {
      expect(existsSync(join(dir, 'done'))).toBe(true)
      expect(isAlive(s.pid)).toBe(when === 'after')
    })
    const b = await start()
    if (when === 'after') {
      expect((await b.list())[0]).toMatchObject({ id: s.id, alive: true, gap: false })
      writeFileSync(join(dir, 'finish'), '')
    }
    await waitFor(async () =>
      expect((await b.list())[0]).toMatchObject({ id: s.id, alive: false, exitCode: 9, gap: false }),
    )
    expect(count(await b.text(s.id), 'last-42')).toBe(1)
    await b.kill()
    const c = await start()
    expect((await c.list())[0]).toMatchObject({ id: s.id, alive: false, exitCode: 9, gap: false })
    expect(count(await c.text(s.id), 'last-42')).toBe(1)
  })
}

test('output produced while reattaching is neither lost nor duplicated', async ({ onTestFinished }) => {
  const { start, a, s } = await setup(onTestFinished)
  await ready(a, s.id)
  await a.write(s.id, counter)
  let d = a
  for (const at of [20, 80, 140]) {
    await waitFor(async () => expect(numbers(await d.text(s.id)).at(-1)).toBeGreaterThan(at))
    await d.kill()
    await sleep(200)
    d = await start()
  }
  await waitFor(async () => expect(numbers(await d.text(s.id)).at(-1)).toBeGreaterThan(200))
  const text = await d.text(s.id)
  const seen = numbers(text)
  expect(seen[0], screenStart(text)).toBe(1)
  expectConsecutive(seen)
  expect((await d.list())[0]!.gap).toBe(false)
})

test('comes back at the resized size', async ({ onTestFinished }) => {
  const { start, a, s } = await setup(onTestFinished)
  await a.resize(s.id, 57, 20)
  await a.kill()
  const b = await start()
  expect((await b.list())[0]).toMatchObject({ cols: 57, rows: 20, alive: true })
  await works(b, s.id)
})

test('finds a live shell even if the saved information is corrupt', async ({ onTestFinished }) => {
  const { start, a, s, sessionFile } = await setup(onTestFinished)
  await works(a, s.id)
  await a.kill()
  writeFileSync(sessionFile, '{"id":')
  const b = await start()
  expect(await b.list()).toEqual([expect.objectContaining({ ...s, title: anyTitle, gap: true })])
  expect(existsSync(`${sessionFile}.broken`)).toBe(true)
  await works(b, s.id)
})

test('even if the session folder is gone, recovers the shell as the same session and leaves no ghosts', async ({
  onTestFinished,
}) => {
  const { dir, start, a, s } = await setup(onTestFinished)
  await a.kill()
  await rm(join(dir, 'sessions', s.id), { recursive: true })
  const b = await start()
  expect(await b.list()).toEqual([expect.objectContaining({ ...s, title: anyTitle, gap: true })])
  await b.kill()
  const c = await start()
  expect(await c.list()).toEqual([expect.objectContaining({ ...s, title: anyTitle, gap: true })])
  await works(c, s.id)
})

test('if the host dies too, keeps the last screen and reports the end', async ({ onTestFinished }) => {
  const { start, a, s, sessionFile } = await setup(onTestFinished)
  const done = await a.create({ cwd: s.cwd })
  await a.write(done.id, `exit 3${ENTER}`)
  await waitFor(async () => expect((await a.list())[1]).toMatchObject({ alive: false, exitCode: 3 }))
  await works(a, s.id)
  await a.kill()
  // This is the host started by this test.
  const { hostPid } = JSON.parse(readFileSync(sessionFile, 'utf8')) as { hostPid: number }
  process.kill(hostPid, 'SIGTERM')
  await waitFor(() => expect(isAlive(hostPid)).toBe(false))
  const b = await start()
  const [lost, finished] = [s, done].map(async (x) => (await b.list()).find((y) => y.id === x.id))
  expect(await lost).toMatchObject({ alive: false, gap: true })
  expect(await lost).not.toHaveProperty('exitCode')
  // A session that had already ended lost nothing.
  expect(await finished).toMatchObject({ alive: false, exitCode: 3, gap: false })
  expect(await b.text(s.id)).toContain('back-42')
  await b.close(s.id)
  expect(await b.list()).toHaveLength(1)
})

test('while a daemon is alive, a second one is refused and the first continues', async ({ onTestFinished }) => {
  const { start, a, s } = await setup(onTestFinished)
  await expect(start()).rejects.toThrow('The host did not accept the connection')
  await works(a, s.id)
})

test.skipIf(win)('does not answer again the queries in the restored log', async ({ onTestFinished }) => {
  const { dir, start, a, s } = await setup(onTestFinished)
  // With a foreground command running, an incoming reply shows on screen as ^[[row;colR.
  const replies = async (d: Driver) => (await d.text(s.id)).match(/\^\[\[\d+;\d+R/g)?.length ?? 0
  const ask = "printf '\\033[6n'"
  await a.write(s.id, `${ask}; sleep 1\n`)
  await waitFor(async () => expect(await replies(a)).toBe(1))
  await a.write(s.id, `\n${whileAway(ask).trimEnd()}; sleep 3\n`)
  await a.text(s.id)
  await a.kill()
  await letItRun(dir)
  const b = await start()
  await works(b, s.id)
  expect(await replies(b)).toBe(1)
})

test('output from before a resize also comes back in its original shape', async ({ onTestFinished }) => {
  const { start, a, s } = await setup(onTestFinished)
  // A screen drawn for 80 columns by moving the cursor
  await a.write(
    s.id,
    win
      ? `[Console]::Write("$([char]27)[2J$([char]27)[1;61HRIGHT$([char]27)[2;1Hx")${ENTER}`
      : "printf '\\033[2J\\033[1;61HRIGHT\\033[2;1Hx'\n",
  )
  await waitFor(async () => expect(await a.text(s.id)).toContain('RIGHT'))
  await a.resize(s.id, 50, 20)
  await works(a, s.id)
  // Read the screen to compare only after the prompt following the command has arrived.
  const before = await waitFor(async () => {
    const text = await a.text(s.id)
    expect(text).toMatch(/[>$#]$/)
    return text
  })
  await a.kill()
  const b = await start()
  expect(await b.text(s.id)).toBe(before)
})

test('if the disk fills up and then the daemon dies, the missing mark remains and output is not duplicated', async ({
  onTestFinished,
}) => {
  const { dir, start, a, s } = await setup(onTestFinished)
  const say = async (word: string) => {
    await a.write(s.id, printLine(word, '-42'))
    await waitFor(async () => expect(await a.text(s.id)).toContain(`${word}-42`))
  }
  await say('one')
  writeFileSync(join(dir, 'disk-full'), '')
  await say('lost')
  await rm(join(dir, 'disk-full'))
  await say('after')
  await a.kill()
  const b = await start()
  expect((await b.list())[0]).toMatchObject({ alive: true, gap: true })
  expect(count(await b.text(s.id), 'after-42')).toBe(1)
  await works(b, s.id)
})

test.skipIf(win)('even if one session has an unreadable log, the others are restored', async ({ onTestFinished }) => {
  const { dir, start, a, s } = await setup(onTestFinished)
  const other = await a.create({ cwd: dir })
  await works(a, other.id)
  await a.kill()
  const log = join(dir, 'sessions', s.id, 'log-0')
  chmodSync(log, 0o000)
  onTestFinished(() => Promise.resolve(existsSync(log) ? chmodSync(log, 0o600) : undefined))
  const b = await start()
  const list = await b.list()
  expect(list.find((x) => x.id === s.id)).toMatchObject({ alive: true, gap: true })
  expect(list.find((x) => x.id === other.id)).toMatchObject({ alive: true, gap: false })
  await works(b, s.id)
  expect(await b.text(other.id)).toContain('back-42')
  expect(existsSync(log)).toBe(true)
})

test("the mark that an ended session's checkpoint is corrupt remains at the next start", async ({ onTestFinished }) => {
  const { dir, start, a, s } = await setup(onTestFinished)
  await a.write(s.id, `exit 3${ENTER}`)
  await waitFor(async () => expect((await a.list())[0]!.alive).toBe(false))
  await a.kill()
  writeFileSync(join(dir, 'sessions', s.id, 'checkpoint.json'), '{')
  const b = await start()
  expect((await b.list())[0]!.gap).toBe(true)
  await b.kill()
  const c = await start()
  expect((await c.list())[0]).toMatchObject({ exitCode: 3, gap: true })
})

test('restores scrollback and more than 512 KiB of offline output without a gap', async ({ onTestFinished }) => {
  const { dir, start, a, s } = await setup(onTestFinished)
  await ready(a, s.id)
  const before = await a.text(s.id)
  await a.write(s.id, whileAway(flood(80000)))
  await a.kill()
  await letItRun(dir)
  const b = await start()
  const text = await b.text(s.id)
  expect(before).toContain('ready-42')
  // ConPTY can repaint lines with cursor moves. Only Unix PTYs expose the exact line stream.
  if (!win) {
    const raw = SessionLog.open(join(dir, 'sessions', s.id))
      .tail(1024 * 1024)
      .toString()
    expect(count(raw, 'ready-42')).toBe(1)
    const all = numbers(raw.replaceAll('\r', ''))
    expect(all.length, screenStart(raw)).toBe(80000)
    expectConsecutive(all)
  }
  expect(numbers(text).at(-1)).toBe(80000)
  expectConsecutive(numbers(text))
  expect((await b.list())[0]).toMatchObject({ pid: s.pid, alive: true, gap: false })
  await b.write(s.id, printLine('after', '-42'))
  await waitFor(async () => expect(await b.text(s.id)).toContain('after-42'))
})
