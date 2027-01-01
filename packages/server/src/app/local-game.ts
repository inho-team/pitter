import { randomUUID } from 'node:crypto'
import { realpathSync, statSync } from '../diagnostics/sync-fs.js'
import { isAbsolute } from 'node:path'
import { getConnInfo } from '@hono/node-server/conninfo'
import type { Hono } from 'hono'
import type { CliServices } from '../cli/cli-access.js'
import { mountGameRoutes } from '../game/game-routes.js'
import { GameRegistry } from '../game/registry.js'
import { GameService } from '../game/service.js'
import { sameToken } from '../shared/http.js'

/** Only the server operator can select a project. A client cannot enable Unity or select the editor. */
export function localGame(app: Hono, token: string, approvals: CliServices['approvals'], log: (line: string) => void) {
  const project = process.env.PITTER_UNITY_PROJECT
  if (!project || !isAbsolute(project) || !approvals) return
  const identity = () => {
    const stat = statSync(project)
    if (realpathSync(project) !== project || !stat.isDirectory()) throw new Error('Invalid project')
    return [stat.dev, stat.ino].join('/')
  }
  let trusted: string
  try {
    trusted = identity()
  } catch {
    log('Unity disabled. Check the configured project path.')
    return
  }
  let registry: GameRegistry | undefined
  mountGameRoutes(
    app,
    async (signal) => {
      const { UnityAdapter } = await import('@pitter/game-unity')
      if (!registry) {
        const engines = new GameRegistry(['unity'])
        engines.register(new UnityAdapter({ workspace: project }))
        registry = engines
      }
      let seq = 0
      return new GameService(registry, {
        engine: 'unity',
        project,
        taskId: randomUUID(),
        nextSequence: () => ++seq,
        emit: (event) => log(`Unity ${event.taskId} ${event.seq} ${event.status}`),
        approve: async (command) => {
          if (signal.aborted || identity() !== trusted) return false
          const state = await approvals.wait({
            operation: 'game.unity',
            summary: 'Unity · ' + command.action,
            target: project,
            impact: JSON.stringify(command),
            inspect: identity,
            signal,
          })
          return state === 'approved' && !signal.aborted && identity() === trusted
        },
      })
    },
    async (c, next) => {
      const header = c.req.header('authorization')
      if (
        !header?.startsWith('Bearer ') ||
        !sameToken(header.slice(7), token) ||
        getConnInfo(c).remote.address !== '127.0.0.1'
      )
        return c.json({ code: 'unauthorized', message: 'Local CLI access required.' }, 401)
      await next()
    },
  )
}
