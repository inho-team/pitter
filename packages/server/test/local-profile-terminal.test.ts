import { mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SessionManager } from '@pitter/daemon'
import { expect, onTestFinished, test, vi } from 'vitest'
import { pinProfile } from '../src/hosts/local-profile-files.js'
import { LocalTerminals } from '../src/terminals/local-terminals.js'
import { TerminalResume } from '../src/terminals/terminal-resume.js'
import { setup, WT } from './terminal-fixture.js'

test('a managed profile cannot reach the remote daemon', async () => {
  const { daemon, terminals, id } = await setup()
  await expect(terminals.launch(id, WT.id, ['codex'], { id: 'office', stamp: 'test' })).rejects.toThrow(/computer/)
  expect(daemon.got).toEqual([])
})

test.each(['claude', 'codex'] as const)(
  '%s terminal resume checks the saved directory and passes only local CLI settings',
  async (engine) => {
    const dataDir = realpathSync.native(mkdtempSync(join(tmpdir(), 'profile-terminal-')))
    onTestFinished(() => {
      vi.restoreAllMocks()
      vi.unstubAllEnvs()
      rmSync(dataDir, { recursive: true, force: true })
    })
    const root = join(dataDir, 'provider-profiles')
    const path = join(root, engine, 'office')
    mkdirSync(path, { recursive: true })
    mkdirSync(join(dataDir, 'terminals', 'sessions'), { recursive: true })
    writeFileSync(join(root, engine + '.json'), JSON.stringify({ profiles: [{ id: 'office' }] }))
    vi.stubEnv('ANTHROPIC_API_KEY', 'ignored')
    vi.stubEnv('OPENAI_API_KEY', 'ignored')
    const ref = { engine, ...pinProfile(dataDir, engine, 'office') }
    const create = vi.fn(async (_opts: Parameters<SessionManager['create']>[0]) => ({ id: 'new' }))
    const session = {
      id: 'old',
      alive: false,
      worktreeId: 'w',
      cols: 80,
      rows: 24,
      resume: [engine, engine === 'codex' ? 'resume' : '--resume', 'abc'],
    }
    const manager = { list: () => [session], profile: () => ref, onChange: vi.fn(), create }
    vi.spyOn(SessionManager, 'open').mockResolvedValue(manager as unknown as SessionManager)
    const owner = new LocalTerminals(
      { dataDir, daemonFile: 'fake', daemonNode: 'fake' },
      async () => dataDir,
      () => false,
      vi.fn(),
    )
    const resume = new TerminalResume(
      () => owner,
      (_h, _cmd, start) => start(),
    )
    const cmd = {
      v: 1,
      type: 'terminal.resume',
      hostId: 'local',
      terminalId: 'krill:old',
      reqId: 'r',
      action: 'start',
    } as const
    await expect(resume.handle(cmd)).resolves.toMatchObject({ available: true, made: { terminalId: 'krill:new' } })
    const profile = create.mock.calls[0]![0].profile!
    const launch = profile()
    expect(launch.ref).toEqual(ref)
    expect(launch.env[engine === 'codex' ? 'CODEX_HOME' : 'CLAUDE_CONFIG_DIR']).toBe(path)
    expect(launch.env).not.toHaveProperty('ANTHROPIC_API_KEY')
    expect(launch.env).not.toHaveProperty('OPENAI_API_KEY')
    renameSync(path, path + '-old')
    mkdirSync(path)
    expect(profile).toThrow(/profile/)
    await expect(resume.handle({ ...cmd, action: 'check' })).resolves.toMatchObject({ available: false })
    await expect(resume.handle(cmd)).rejects.toThrow(/profile/)
    expect(create).toHaveBeenCalledOnce()
  },
)
