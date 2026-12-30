import { LocalSessions } from '../../../packages/server/src/agents/local-session.js'
import { localIdentity } from '../../../packages/server/src/hosts/local-identity.js'
import { LocalProjects } from '../../../packages/server/src/projects/local-projects.js'
import { openStore } from '../../../packages/server/src/storage/store.js'

// Persist a blank chat for each browser before the server reads its own profile.
export async function seedEmptyChats(dataDir: string, repo: string, scratch: string) {
  const store = openStore(dataDir)
  try {
    const projects = new LocalProjects(store, () => {})
    await projects.register(repo)
    const { worktree } = await projects.register(scratch)
    const { id: hostId } = localIdentity(store)
    const sessions = new LocalSessions({
      store,
      resolve: (_, id) => projects.root(id),
      providers: [
        {
          id: 'claude',
          available: async () => true,
          run: async () => {
            throw Error('Empty chat must not send.')
          },
        },
      ],
    })
    try {
      for (const browser of ['chromium', 'webkit'])
        await sessions.ensureAutomation({
          hostId,
          worktreeId: worktree,
          sessionId: 'empty-' + browser,
          agent: 'claude',
        })
    } finally {
      sessions.dispose()
    }
  } finally {
    store.close()
  }
}
