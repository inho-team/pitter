import { phoneAction } from './phone-actions.js'
import { ExecutionLocked } from '../shared/http.js'
import { mountProjectHub } from './project-hub.js'
import { refinePrompt } from '../channels/refine-prompt.js'
import { mountCheckpoints } from '../git/checkpoint-hosts.js'
import { mountChannels } from '../channels/channel-routes.js'
import type { ChannelService } from '../channels/channels.js'
import { mountBotTools, type BotTools } from '../channels/bot-tools.js'
import { mountCalendar, type CalendarService } from '../schedule/calendar.js'
import { mountSchedule } from '../schedule/schedule.js'
import { calendarTrigger, type ApiError } from '@pitter/protocol'
import { Hono, type Context } from 'hono'
import { mountDeviceRoutes } from '../devices/device-routes.js'
import type { DeviceService } from '../devices/devices.js'
import { mountFilePreviews } from '../git/file-preview.js'
import { mountWorktreeFileRoutes } from '../git/file-routes.js'
import { mountGitRoutes } from '../git/git-routes.js'
import { mountHostPreferenceRoutes, mountSettingsRoutes, type SettingsStore } from '../hosts/settings-routes.js'
import type { TeamsService } from '../teams/teams.js'
import { mountPersonal } from '../teams/personal-routes.js'
import { mountTeamsRoutes } from '../teams/teams-routes.js'
import { mountWorkflowRoutes } from '../workflows/workflow-routes.js'
import type { TicketsService } from '../teams/tickets.js'
import type { WorkflowsService } from '../workflows/workflows.js'
import type { WorkflowRunner } from '../workflows/workflow-routes.js'
import { type HostsService } from '../hosts/hosts-service.js'
import { mountFileRoutes, type HeldFiles } from '../agents/agent-files.js'
import { mountSpeechRoutes } from '../agents/speech-routes.js'
import { mountVisualRoutes, type ReadImage } from '../agents/visual-routes.js'
import { toApiError, cookieValue, sameToken } from '../shared/http.js'
import { mountVideoFileRoute, mountVideoRoutes } from '../video/video-routes.js'
import type { VideoService } from '../video/video.js'
import { mountUnityStudio } from './studio-access.js'
import { mountSceneRoutes } from '../scenes/scene-routes.js'
import type { SceneService } from '../scenes/scenes.js'
import { mountKnowledgeFileRoute, mountKnowledgeRoutes } from '../knowledge/knowledge-routes.js'
import type { KnowledgeService } from '../knowledge/knowledge.js'
import { mountTerminalFileRoutes } from '../terminals/terminal-files.js'

function tokenFrom(header: string | undefined, cookie: string | undefined): string | undefined {
  if (header?.startsWith('Bearer ')) return header.slice(7)
  return cookieValue(cookie, 'pitter_session')
}

/** Local window: the session token in Bearer or the pitter_session cookie. */
export const sessionTokenApiAuth = (token: string) => (c: Context) =>
  sameToken(tokenFrom(c.req.header('authorization'), c.req.header('cookie')), token)

export type ApiOptions = {
  approveLocalProject?: ((path: string) => Promise<boolean>) | undefined
  previewDevice?: (c: Context) => string
  onPreviewRevoker?: (revoke: (id: string) => void) => void
  calendar?: CalendarService
  /** Whether an /api/* request may be accepted. */
  auth: (c: Context) => boolean | Promise<boolean>
  /** Routes placed before authentication (external device registration). */
  before?: (app: Hono) => void
  /** Settings store (SQLite settings). */
  store: SettingsStore
  /** Where files to attach to a chat are held for a while. */
  files: HeldFiles
  /** Teams and members. */
  teams: TeamsService
  /** Tickets. */
  tickets: TicketsService
  /** Workflows and their runner. */
  workflows: WorkflowsService
  channels?: ChannelService
  /** Tools made by bots. */
  botTools?: BotTools
  /** Whether the phone has opened the admin lock. Used by bot tools and knowledge. Absent on the Mac window, which is not blocked. */
  canExecute?: (c: Context) => boolean
  unlocked?: (c: Context) => boolean
  runner: WorkflowRunner
  /** Images attached to chat messages. */
  suggestions?: ((enabled: boolean) => void) | undefined
  chatImage: ReadImage
  /** Video engine. */
  unityStudio?: import('@pitter/protocol').UnityStudioBridge | undefined
  video?: VideoService
  /** 3D scenes. */
  scenes?: SceneService
  /** Knowledge. */
  knowledge?: KnowledgeService
  /** Device pane (simulators and emulators). */
  devices?: DeviceService
  /** The request came from a phone (external listener). Opens the device screen at phone size. */
  phoneClient?: boolean
}

export function createApi(hosts: HostsService, opts: ApiOptions): Hono {
  const app = new Hono()
  opts.before?.(app)
  // In an artifact address the token itself is the authentication, so keep it outside the auth middleware.
  if (opts.video) mountVideoFileRoute(app, opts.video)
  if (opts.knowledge) mountKnowledgeFileRoute(app, opts.knowledge)
  app.use('/api/*', async (c, next) => {
    if (!(await opts.auth(c)))
      return c.json({ code: 'unauthorized', message: 'Authentication is required.' } satisfies ApiError, 401)
    if (opts.canExecute && (await phoneAction(c)) && !opts.canExecute(c))
      return c.json({ code: 'locked', message: new ExecutionLocked().message }, 403)
    await next()
  })
  app.get('/api/v1/hosts', (c) => c.json(hosts.summaries()))
  app.get('/api/v1/hosts/:id/tree', async (c) => {
    try {
      return c.json(await hosts.tree(c.req.param('id')))
    } catch (e) {
      const { status, body } = toApiError(e)
      return c.json(body, status)
    }
  })
  mountGitRoutes(app, hosts)
  mountCheckpoints(app, hosts)
  mountWorktreeFileRoutes(app, hosts)
  const revokePreview = mountFilePreviews(app, hosts, opts.previewDevice)
  opts.onPreviewRevoker?.(revokePreview)
  mountTerminalFileRoutes(app, hosts, opts.previewDevice)
  mountVisualRoutes(app, hosts, opts.chatImage)
  mountSpeechRoutes(app, hosts)
  mountFileRoutes(app, opts.files)
  if (opts.devices) mountDeviceRoutes(app, opts.devices, { phoneClient: opts.phoneClient === true })
  mountCalendar(app, opts.calendar, !!opts.phoneClient)
  mountSchedule(
    app,
    opts.store,
    (id) => opts.tickets.snapshot().tickets.some((t) => t.id === id),
    (id, ticketId, time) =>
      opts.workflows
        .list()
        .some(
          (w) => w.id === id && !!calendarTrigger(w, ticketId, time) && (!ticketId || !!opts.tickets.find(ticketId)),
        ),
    (id) =>
      id.startsWith('team:')
        ? opts.teams.snapshot().teams.some((t) => t.id === id.slice(5) && t.leadId && t.memberIds.includes(t.leadId))
        : opts.teams.snapshot().members.some((m) => m.id === id),
  )
  app.post(
    '/api/v1/templates/refine',
    refinePrompt(() => hosts.router?.refinement()),
  )
  mountProjectHub(app, hosts, opts)
  mountSettingsRoutes(app, hosts, opts.store, opts.suggestions, opts.phoneClient)
  if (!opts.phoneClient) mountHostPreferenceRoutes(app, hosts)
  if (opts.channels) mountChannels(app, opts.channels, opts.unlocked, opts.canExecute)
  if (opts.botTools) mountBotTools(app, opts.botTools, opts.unlocked)
  mountTeamsRoutes(app, opts.teams, opts.tickets, opts.unlocked)
  mountPersonal(app, opts.teams.assistant.personal, opts.unlocked)
  mountWorkflowRoutes(app, opts.workflows, opts.runner, opts.canExecute)
  mountUnityStudio(app, opts.unityStudio)
  if (opts.video) mountVideoRoutes(app, opts.video)
  if (opts.scenes) mountSceneRoutes(app, opts.scenes)
  if (opts.knowledge) mountKnowledgeRoutes(app, opts.knowledge, opts.unlocked)
  return app
}
