import type { SshDetail, ToolData, ToolPage } from '@pitter/protocol'

export function createCatalog() {
  const sshDetails = new Map<string, Map<string, SshDetail>>()
  const catalogs = new Map<string, Record<ToolPage, ToolData>>()
  const reviews = new Map<
    string,
    { token: string; name: string; catalog: boolean; ref?: string | undefined; dev?: boolean }
  >()
  const devPaths = new Map<string, string>()
  function catalog(id: string) {
    if (!catalogs.has(id))
      catalogs.set(id, {
        taskRepos: {
          page: 'taskRepos',
          state: 'ready',
          all: true,
          selected: ['demo', 'docs', 'web'],
          missing: 0,
          revision: 'a'.repeat(64),
          items: [
            {
              id: 'demo',
              name: 'Demo',
              sources: [
                { id: 'demo', name: 'Demo', remote: false },
                { id: 'remote', name: 'Demo', remote: true },
              ],
            },
            { id: 'docs', name: 'Docs', sources: [{ id: 'docs', name: 'Docs', remote: false }] },
            { id: 'web', name: 'Web', sources: [{ id: 'web', name: 'Web', remote: false }] },
          ],
        },
        taskTeams: {
          page: 'taskTeams',
          state: id === 'mini' ? 'disconnected' : 'ready',
          all: true,
          selected: ['product', 'design'],
          missing: 0,
          revision: 'b'.repeat(64),
          items: [
            { id: 'product', name: 'Studio · Product · PRD', sources: [] },
            { id: 'design', name: 'Studio · Design · DES', sources: [] },
          ],
        },
        providers: {
          page: 'providers',
          items: ['Studio', 'Review'].map((name, n) => ({
            id: 'acct' + n,
            provider: 'codex' as const,
            name,
            version: '1',
            active: n === 0,
            paused: false,
            canPause: true,
            up: n > 0,
            down: n === 0,
          })),
        },
        permissions: {
          page: 'permissions',
          items: [
            { id: 'accessibility', name: 'accessibility', state: 'ready' },
            { id: 'screenshots', name: 'screenshots', state: 'missing' },
          ],
        },
        emulator: {
          page: 'emulator',
          items: [
            { id: 'ios', name: 'simctl', state: 'ready' },
            { id: 'serve', name: 'serve-sim', state: 'ready' },
            { id: 'android', name: 'Android SDK', state: id === 'mac' ? 'ready' : 'missing' },
          ],
        },
        integrations: {
          page: 'integrations',
          items: [
            {
              id: 'linear',
              name: 'Linear',
              state: 'configured',
              choices: [
                { id: 'a', name: 'Studio' },
                { id: 'b', name: 'Demo' },
              ],
              selected: 'a',
            },
            { id: 'jira', name: 'Jira', state: 'unconfigured', choices: [], selected: null },
            { id: 'bitbucket', name: 'Bitbucket', state: 'unconfigured', choices: [], selected: null },
          ],
        },
        links: { page: 'links', items: [{ name: 'Review bot', id: 'bot', createdAt: '2026-11-10T03:00:00Z' }] },
        plugins: {
          page: 'plugins',
          enabled: true,
          catalogs: [
            {
              id: 'official',
              name: 'Pitter',
              url: 'https://github.com/example/catalog.git',
              ref: 'main',
              official: true,
              stale: false,
            },
          ],
          items: [
            {
              id: 'demo.markdown',
              name: 'Markdown',
              publisher: 'Demo',
              version: '1.0',
              status: 'running',
              locked: false,
              reviewable: false,
              rights: ['workspace.read'],
              source: 'git',
              execution: 'trusted-worker',
              updatable: true,
              removable: true,
              restartable: true,
            },
          ],
        },
        profiles: { page: 'profiles', items: [{ id: 'default', name: 'Default', scope: 'default', managed: false }] },
        mcp: {
          page: 'mcp',
          allowed: ['codex', 'claude'],
          items: [
            {
              id: 'demo-docs',
              name: 'Documentation',
              scope: {
                later: true,
                projects: [
                  { id: 'demo', name: 'Demo', enabled: true },
                  { id: 'folder:docs', name: 'Design', enabled: false },
                ],
              },
              transport: 'command',
              agentsOff: ['claude'],
              sharedProcess: false,
              locked: false,
            },
          ],
        },
        ssh: { page: 'ssh', items: [{ id: 'host', name: 'Development', connected: false, generation: 1 }] },
        automations: {
          page: 'automations',
          items: [
            {
              id: 'job',
              timing: {
                name: 'Review',
                timezone: 'Asia/Seoul',
                rrule: 'FREQ=DAILY;BYHOUR=9;BYMINUTE=0',
                missedRunGraceMinutes: 720,
              },
              name: 'Review',
              enabled: true,
              nextRunAt: Date.now() + 3600000,
              updatedAt: 1,
              timezone: 'Asia/Seoul',
              agentId: 'codex',
              locked: false,
            },
          ],
        },
        account: {
          page: 'account',
          items: [
            { id: 'a', name: 'Demo' },
            { id: 'b', name: 'Test' },
          ],
          current: 'a',
          state: 'signed-in',
          storage: 'os-keychain',
        },
      })
    return catalogs.get(id)!
  }

  return { sshDetails, reviews, devPaths, catalog }
}
