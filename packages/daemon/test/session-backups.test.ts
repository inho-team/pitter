import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { loadSessions } from '../src/restore.js'
import { saveSession } from '../src/session-entry.js'
import type { WriteFile } from '../src/session-log.js'
import type { SavedSession } from '../src/session-types.js'
import { win } from './helpers.js'

const folders: string[] = []
afterEach(() => {
  for (const dir of folders.splice(0)) rmSync(dir, { recursive: true, force: true })
  vi.restoreAllMocks()
})

const ID = '11111111-1111-4111-8111-111111111111'
const BROKEN = 'session-backups'
const SNAPSHOTS = 'session-snapshots'

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'pitter-session-copies-'))
  folders.push(root)
  const sessions = join(root, 'sessions')
  const folder = join(sessions, ID)
  mkdirSync(folder, { recursive: true, mode: 0o700 })
  const saved: SavedSession = {
    id: ID,
    pid: 11,
    hostPid: 12,
    ptyId: 3,
    cwd: join(root, 'work'),
    shell: 'sh',
    createdAt: '2027-01-01T00:00:00.000Z',
    cols: 80,
    rows: 24,
    alive: true,
    gap: false,
  }
  const names = (kind: string) => (existsSync(join(folder, kind)) ? readdirSync(join(folder, kind)).sort() : [])
  const contents = (kind: string) => names(kind).map((file) => readFileSync(join(folder, kind, file), 'utf8'))
  const path = join(folder, 'session.json')
  return { sessions, folder, path, saved, names, contents, text: () => readFileSync(path, 'utf8') }
}

/** The copies record their time in the name, so a fresh daemon reads the same interval from disk. */
function backdate(folder: string, kind: string, minutes: number) {
  const newest = readdirSync(join(folder, kind)).sort().at(-1)!
  renameSync(join(folder, kind, newest), join(folder, kind, `session-${Date.now() - minutes * 60_000}.json`))
}

const failing =
  (match: string): WriteFile =>
  (path, data, flag) => {
    if (path.includes(match)) throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' })
    writeFileSync(path, data, { flag, mode: 0o600 })
  }

const mode = (path: string) => statSync(path).mode & 0o777

describe('session copies', { concurrent: false }, () => {
  test('keeps the bytes of a session file that is not valid JSON and says where they are', () => {
    const f = fixture()
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    writeFileSync(f.path, '{"id":')
    expect(loadSessions(f.sessions)).toEqual([expect.objectContaining({ id: ID, alive: true, gap: true, pid: 0 })])
    expect(f.contents(BROKEN)).toEqual(['{"id":'])
    expect(errors.mock.calls.flat().join('\n')).toContain(join(f.folder, BROKEN))
    // A rollback still finds the file under the name older daemons use.
    expect(existsSync(`${f.path}.broken`)).toBe(true)
  })

  test('keeps a session file whose shape it cannot use', () => {
    const f = fixture()
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const unusable = JSON.stringify({ ...f.saved, cols: '80' })
    writeFileSync(f.path, unusable)
    expect(loadSessions(f.sessions)).toEqual([expect.objectContaining({ id: ID, gap: true, pid: 0 })])
    expect(f.contents(BROKEN)).toEqual([unusable])
  })

  test('keeps the three newest damaged files and no more', () => {
    const f = fixture()
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    for (const round of [1, 2, 3, 4]) {
      writeFileSync(f.path, `{"round":${round}`)
      loadSessions(f.sessions)
    }
    expect(f.contents(BROKEN)).toEqual(['{"round":2', '{"round":3', '{"round":4'])
  })

  test('stores the copies as privately as the session file itself', () => {
    const f = fixture()
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    writeFileSync(f.path, 'not json', { mode: 0o600 })
    loadSessions(f.sessions)
    saveSession(f.folder, f.saved)
    const copies = [join(f.folder, BROKEN, f.names(BROKEN)[0]!), join(f.folder, SNAPSHOTS, f.names(SNAPSHOTS)[0]!)]
    if (win) expect(copies.every(existsSync)).toBe(true)
    else for (const copy of copies) expect(mode(copy)).toBe(0o600)
  })

  test('refuses to overwrite a damaged file it could not keep, and keeps it at the next save', () => {
    const f = fixture()
    writeFileSync(f.path, 'not json')
    expect(() => saveSession(f.folder, f.saved, failing(BROKEN))).toThrow('ENOSPC')
    expect(f.text()).toBe('not json')
    expect(f.names(BROKEN)).toEqual([])
    saveSession(f.folder, f.saved)
    expect(f.contents(BROKEN)).toEqual(['not json'])
    expect(JSON.parse(f.text())).toMatchObject({ id: ID, pid: 11 })
  })

  test('a save that fails again does not pile up copies of the same bytes', () => {
    const f = fixture()
    writeFileSync(f.path, 'not json')
    const save = () => saveSession(f.folder, f.saved, failing('session.json.tmp'))
    for (const _ of [1, 2, 3]) expect(save).toThrow('ENOSPC')
    expect(f.contents(BROKEN)).toEqual(['not json'])
    expect(f.text()).toBe('not json')
  })

  test('copies the state it just saved', () => {
    const f = fixture()
    saveSession(f.folder, f.saved)
    expect(f.contents(SNAPSHOTS)).toEqual([f.text()])
  })

  test('copies the state at most once a quarter hour, across a restart too', () => {
    const f = fixture()
    saveSession(f.folder, f.saved)
    saveSession(f.folder, { ...f.saved, gap: true })
    expect(f.names(SNAPSHOTS)).toHaveLength(1)
    backdate(f.folder, SNAPSHOTS, 5)
    saveSession(f.folder, { ...f.saved, cols: 100 })
    expect(f.names(SNAPSHOTS)).toHaveLength(1)
    backdate(f.folder, SNAPSHOTS, 20)
    saveSession(f.folder, { ...f.saved, cols: 120 })
    expect(f.names(SNAPSHOTS)).toHaveLength(2)
    expect(f.contents(SNAPSHOTS).at(-1)).toContain('"cols":120')
  })

  test('does not copy a state that has not changed', () => {
    const f = fixture()
    saveSession(f.folder, f.saved)
    backdate(f.folder, SNAPSHOTS, 20)
    saveSession(f.folder, f.saved)
    expect(f.names(SNAPSHOTS)).toHaveLength(1)
  })

  test('keeps 48 copies of the state and drops the oldest', () => {
    const f = fixture()
    const folder = join(f.folder, SNAPSHOTS)
    mkdirSync(folder, { recursive: true, mode: 0o700 })
    for (let i = 10; i < 58; i++) writeFileSync(join(folder, `session-10000000${i}.json`), `{"old":${i}}`)
    saveSession(f.folder, f.saved)
    const names = f.names(SNAPSHOTS)
    expect(names).toHaveLength(48)
    expect(names).not.toContain('session-1000000010.json')
    expect(names[0]).toBe('session-1000000011.json')
    expect(f.contents(SNAPSHOTS).at(-1)).toBe(f.text())
  })

  test('copies the session file alone, never the screen or its scrollback', () => {
    const f = fixture()
    writeFileSync(join(f.folder, 'log-0'), 'output nobody else may read')
    writeFileSync(join(f.folder, 'checkpoint.json'), '{"generation":0,"serialized":"screen"}')
    saveSession(f.folder, f.saved)
    expect(f.contents(SNAPSHOTS)).toEqual([f.text()])
  })

  test('a copy that cannot be written does not stop the session from being saved', () => {
    const f = fixture()
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    saveSession(f.folder, f.saved, failing(SNAPSHOTS))
    expect(JSON.parse(f.text())).toMatchObject({ id: ID, pid: 11 })
    expect(f.names(SNAPSHOTS)).toEqual([])
    expect(errors.mock.calls.flat().join('\n')).toContain('ENOSPC')
  })
})
