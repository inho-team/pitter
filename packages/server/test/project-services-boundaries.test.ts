import { afterEach, expect, test, vi } from 'vitest'
import { MissingReference, projectServices } from '../src/hosts/local-project-github.js'

const cli = vi.hoisted(() =>
  vi.fn<(command: string, args: string[], options: { env: NodeJS.ProcessEnv }) => Promise<{ stdout: string }>>(),
)
vi.mock('node:child_process', async () => {
  const { promisify } = await import('node:util')
  return { execFile: Object.assign(vi.fn(), { [promisify.custom]: cli }) }
})
afterEach(() => {
  cli.mockReset()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})
function github(host: string) {
  for (const name of ['GH_TOKEN', 'GITHUB_TOKEN', 'GH_ENTERPRISE_TOKEN', 'GITHUB_ENTERPRISE_TOKEN'])
    vi.stubEnv(name, 'fixture-other')
  const login = 'fixture'
  const status = { hosts: { [host]: [{ state: 'success', active: true, host, login, tokenSource: 'keyring' }] } }
  const commands: string[][] = []
  cli.mockImplementation(async (command, args, { env }) => {
    expect(command).toBe('gh')
    expect(env.GH_PROMPT_DISABLED).toBe('1')
    commands.push(args)
    if (args[1] === 'status') return { stdout: JSON.stringify(status) }
    const keys = Object.keys(env).filter((s) => /^(GH|GITHUB)(_ENTERPRISE)?_TOKEN$/.test(s))
    if (args[1] === 'token') {
      expect(keys).toEqual([])
      expect(args).toEqual(['auth', 'token', '--hostname', host, '--user', login])
      return { stdout: 'fixture-picked\n' }
    }
    const key = host === 'github.com' ? 'GH_TOKEN' : 'GH_ENTERPRISE_TOKEN'
    expect(keys).toEqual([key])
    expect(env[key]).toBe('fixture-picked')
    if (args[3] === 'user') return { stdout: JSON.stringify({ login }) }
    if (args[3]?.includes('/missing')) throw Object.assign(Error('private'), { stderr: '(HTTP 404)' })
    return { stdout: '{"ok":true}' }
  })
  return { commands, account: { host, user: login } }
}

test.each(['github.com', 'git.example.test'])(
  'checks account ownership and permits only a non-forced update at %s',
  async (host) => {
    const { account, commands } = github(host)
    const api = await projectServices.connect(host, account)
    const sha = 'a'.repeat(40)
    const path = 'repos/example/demo/git/refs/heads/main'
    expect(await api(path, { sha, force: false })).toEqual({ ok: true })
    expect(commands.at(-1)).toEqual([
      'api',
      '--hostname',
      host,
      path,
      '--method',
      'PATCH',
      '-f',
      'sha=' + sha,
      '-F',
      'force=false',
    ])
    await expect(api('repos/example/demo/git/ref/heads/missing')).rejects.toBeInstanceOf(MissingReference)
    await expect(api('repos/example/missing')).rejects.toThrow('Check your GitHub account')
  },
)
test('rejects an unregistered host and mismatched account before requesting a credential', async () => {
  const { account, commands } = github('github.com')
  await expect(projectServices.connect('other.example.test', account)).rejects.toThrow()
  await expect(projectServices.connect('other.example.test', null)).rejects.toThrow()
  await expect(projectServices.connect('github.com', { ...account, user: 'other' })).rejects.toThrow()
  expect(commands.every((args) => args[1] === 'status')).toBe(true)
})
function jira() {
  vi.stubEnv('JIRA_EMAIL', 'fixture@example.test')
  vi.stubEnv('JIRA_API_TOKEN', 'fixture')
  vi.stubEnv('JIRA_BASE_URL', 'https://example.atlassian.net/board/')
  const request = vi.fn<typeof fetch>()
  vi.stubGlobal('fetch', request)
  return request
}
test('paginates Jira project choices and returns only the allowed fields with the trusted site', async () => {
  const request = jira()
  const page = (id: string, isLast: boolean) =>
    Response.json({ isLast, values: [{ id, key: 'DEV', name: 'Demo', siteId: 'ignored', internal: 'private' }] })
  const urls: string[] = []
  request.mockImplementation(async (url) => {
    urls.push(String(url))
    return page(String(urls.length), urls.length === 2)
  })
  expect(await projectServices.jira()).toEqual({
    connected: true,
    items: ['1', '2'].map((id) => ({ id, key: 'DEV', name: 'Demo', siteId: 'example.atlassian.net' })),
  })
  expect(urls).toEqual(
    [0, 1].map((start) => 'https://example.atlassian.net/rest/api/3/project/search?startAt=' + start),
  )
  expect(request.mock.calls.every(([, init]) => init?.redirect === 'error')).toBe(true)
})
test('does not send credentials to a non-Jira origin or return an incomplete project list', async () => {
  const request = jira()
  request
    .mockResolvedValueOnce(Response.json({ isLast: false, values: [] }))
    .mockResolvedValueOnce(new Response('', { status: 403 }))
  await expect(projectServices.jira()).rejects.toThrow()
  await expect(projectServices.jira()).rejects.toThrow()
  for (const host of [
    'https://example.atlassian.net.example.test',
    'http://example.atlassian.net',
    'https://example.atlassian.net:8000',
  ]) {
    vi.stubEnv('JIRA_BASE_URL', host)
    await expect(projectServices.jira()).rejects.toThrow()
  }
  vi.stubEnv('JIRA_API_TOKEN', '')
  expect(await projectServices.jira()).toEqual({ connected: false, items: [] })
  expect(request).toHaveBeenCalledTimes(2)
})
