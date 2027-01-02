import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SessionManager } from '@pitter/daemon'
import { koreanText, type AgentState } from '@pitter/protocol'

import { expect, onTestFinished, test, vi } from 'vitest'
import { DaemonLinks } from '../src/hosts/daemon-links.js'
import { HostsService } from '../src/hosts/hosts-service.js'
import { openStore } from '../src/storage/store.js'
import { Terminals } from '../src/terminals/terminals.js'

type Start = Awaited<ReturnType<SessionManager['submitPrompt']>>

/** An agent whose editor is ready. State changes come from the test. */
async function rig(state: AgentState['state'] | undefined, start: Start = 'started') {
  const dataDir = mkdtempSync(join(tmpdir(), 'prompt-test-'))
  const store = openStore(dataDir)
  const daemons = new DaemonLinks(store, () => undefined)
  const hosts = new HostsService(store, () => undefined, 60_000, daemons)
  hosts.start()
  const host = hosts.summaries().find((h) => h.isLocal)!.id
  const { worktree } = await hosts.localProjects(host)!.register(dataDir)
  const cwd = await hosts.localProjects(host)!.root(worktree)
  const agent = { state }
  const list = () => [
    {
      id: 's1',
      cwd,
      worktreeId: worktree,
      alive: true,
      ...(agent.state ? { agent: { state: agent.state, at: 1 } } : {}),
    },
  ]
  const manager = {
    list,
    onChange: () => () => undefined,
    create: async () => list()[0],
    agentPrompt: async () => agent.state === undefined || agent.state === 'idle',
    write: vi.fn(),
    submitPrompt: vi.fn(async () => start),
    detach: async () => undefined,
  }
  const open = vi.spyOn(SessionManager, 'open').mockResolvedValue(manager as never)
  const terminals = new Terminals({ hosts, daemons, local: { dataDir, daemonFile: 'unused', daemonNode: 'unused' } })
  onTestFinished(async () => {
    open.mockRestore()
    await terminals.detach()
    daemons.stop()
    hosts.stop()
    store.close()
    rmSync(dataDir, { recursive: true, force: true })
  })
  return { agent, manager, launch: () => terminals.launchAgent(host, worktree, { agent: 'codex', text: 'hello' }) }
}

test('refuses an agent that waits for an approval or an answer, with nothing typed', async () => {
  const t = await rig('blocked')
  const r = await t.launch()
  expect(r).toMatchObject({ delivered: false, reason: 'agent_blocked', warning: expect.stringContaining('not typed') })
  expect(t.manager.write).not.toHaveBeenCalled()
  expect(t.manager.submitPrompt).not.toHaveBeenCalled()
})

test('does not press Enter if the agent asks something after the text went in', async () => {
  const t = await rig('idle')
  t.manager.write.mockImplementation(() => (t.agent.state = 'blocked'))
  const r = await t.launch()
  // The text is already there, so this must not claim that nothing was typed.
  expect(r).toEqual({
    terminalId: 'krill:s1',
    delivered: false,
    warning: expect.stringContaining('Check the terminal'),
  })
  expect(t.manager.submitPrompt).not.toHaveBeenCalled()
})

test('an agent that does not start is not reported as delivered, and the text asks to read the screen first', async () => {
  const t = await rig('idle', 'stalled')
  const r = await t.launch()
  expect(r).toMatchObject({ delivered: false, reason: 'agent_prompt_stalled' })
  expect(r.warning).toContain('may already be in the terminal')
  expect(r.warning).toContain('read the screen before sending it again')
  expect(r.warning).not.toMatch(/lost|not (typed|sent|delivered)/i)
  expect(t.manager.write).toHaveBeenCalledOnce()
  expect(t.manager.submitPrompt).toHaveBeenCalledOnce()
})

test('an agent that ended after the message went in is unconfirmed', async () => {
  const r = await (await rig('idle', 'ended')).launch()
  expect(r).toMatchObject({ delivered: false })
  expect(r).not.toHaveProperty('reason')
})

test.each<[AgentState['state'] | undefined, Start]>([
  ['idle', 'started'],
  [undefined, 'unknown'],
])('delivers when the status is %s and the start is %s', async (state, start) => {
  const t = await rig(state, start)
  expect(await t.launch()).toEqual({ terminalId: 'krill:s1', delivered: true })
  expect(t.manager.write).toHaveBeenCalledExactlyOnceWith('s1', '\x1b[200~hello\x1b[201~')
})

test('both new warnings have a Korean line', async () => {
  for (const t of [await rig('blocked'), await rig('idle', 'stalled')]) {
    const { warning } = await t.launch()
    expect(koreanText(warning!)).toMatch(/[가-힣]/)
  }
})
