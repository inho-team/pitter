import { settings, settingsHelp } from './settings.js'
import { trends } from './trends.js'
import { archive } from './archive.js'
import { reportFailure, reportUsage, withCorrection } from './correction.js'
import { exportChats } from './export.js'
import { batch } from './batch.js'
import { agentUsage } from './agent-usage.js'
import { kibitzer } from './kibitzer.js'
import { agentTeam, teamHelp, restrictTeamDelivery } from './agent-team.js'
import {
  CLI_SESSION_STATUSES,
  optionFix,
  CliTicket,
  TicketEventCursor,
  TicketEventPage,
  TICKET_STATUSES,
  type CliTicketCreate,
  type CliTicketUpdate,
  type TicketStatus,
} from '@pitter/protocol'
import * as z from 'zod'
import { args, key, bodyText, flat, HelpAsked, json, text, UsageError } from './args.js'
import { browser } from './browser.js'
import { call, CliError, teamEnabled, connectionFile } from './client.js'
import { capture } from './capture.js'
import { computer } from './computer.js'
import { drive } from './drive.js'
import { knowledge } from './knowledge.js'
import { design } from './design.js'
import { install, update } from './install.js'
import { debug } from './debug.js'
import { project } from './project.js'
import { host, session, worktree } from './lookup.js'
import { close, read, send, start, stop, wait } from './messages.js'
import { readIssue } from './issue.js'
import { plan } from './plan.js'
import { sweep } from './sweep.js'
import { task } from './tasks.js'
import { terminal } from './terminals.js'
import { game } from './game.js'
import { scene } from './scene.js'
import { video } from './video.js'
import { tool } from './tools.js'
import { goal } from './goal.js'
import { profile } from './profile.js'
import { template, skillDrafts } from './templates.js'
import { doctor } from './doctor.js'
import { skillGuide, skillNames } from './skills.js'

import { agentSessionId } from './io.js'
import type { Io } from './io.js'
export type { Io } from './io.js'
const isHelp = (s: string | undefined) => s === '--help' || s === '-h'

export const USAGE = `Usage:
  Use --error json or PITTER_ERROR_JSON=1 for structured usage errors.
  With --json, a command that fails prints {"ok":false,"error":{"code","message","nextSteps"}}.
  pitter archive import <file>
  pitter archive list
  pitter archive read <source-host> <source-session>
  pitter archive link <source-host> <source-session> <local-worktree> <agent> <new-message>
  pitter export chats <new-file>
  pitter export verify <file>
  pitter batch --json [--file plan.json|-]
  pitter ticket list [--room id] [--team id] [--status ${TICKET_STATUSES.join('|')}] [--json]
  pitter ticket show PIT-12 [--after e41] [--json]
  pitter ticket events PIT-12 [--after e41] [--json]
  pitter ticket import https://github.com/owner/repo/issues/12 [--json]
  pitter ticket create --title "title" [--body-file file|-] [--assignee name|id] [--tag tag] [--status status] [--room id] [--team id] [--json]
  pitter ticket comment PIT-12 --body-file file|- [--reply-to id] [--json]
  pitter ticket update PIT-12 [--status status] [--link "PR #52"] [--tag tag] [--assignee name|id] [--json]
  pitter host list [--json]
  pitter host forward <host> <port> [--local port] [--minutes 1..120] [--json]   (local only, 15 minutes by default, Ctrl-C stops)
  pitter host forward list [--json]
  pitter project add <folder> [--json]
  pitter project list [--json]
  pitter debug list <project>
  pitter debug start <project> <profile> <digest> [--file path --line N] [--parent run]
  pitter debug read <project> <run> [--after sequence]
  pitter debug control <project> <run> <generation> continue|next|in|out|pause|stop
  pitter debug source <project> <run> <file> <line>
  pitter debug patch <project> <run> <file> <digest> (pass oldText and newText as JSON on stdin)
  pitter debug network <page> start|read|stop
  pitter worktree list [--host device] [--repo repository] [--json]
  pitter worktree status <ID> <todo|progress|review|done|none> [--host device] [--json]
  pitter worktree refs --host deviceID --repo repositoryID [--query text] [--json]
  pitter worktree merged --host deviceID [--json]
  pitter worktree current [--json]
  pitter worktree sweep [--host device] [--repo path]... [--older-than days] [--apply] [--json]
  pitter worktree-sweep [same options]
  pitter plan list [--json]
${settingsHelp}
  pitter usage report [--period day|month] [--date YYYY-MM-DD] [--json]
  pitter usage budget --period day|month --estimate-cents N [--warn-cents N] [--limit-cents N]
  pitter usage disable
  pitter plan show|check|review|approve <slug> [--json]
  pitter plan run <slug> [--ticket PIT-12] [--new name | --worktree path] [--make-pr | --ship [--approve-merge SHA]] [--json]
  pitter session list [--host device] [--worktree ID] [--status ${CLI_SESSION_STATUSES.join('|')}] [--json]
  pitter session show <session ID> [--host device] [--json]
  pitter session start (--agent claude|codex|agy | --member memberID) --worktree ID --body-file file|- [--host device] [--retry requestID] [--json]
  pitter session send <session ID> --body-file file|- [--host device] [--retry requestID] [--json]
  pitter session wait <request ID> [--timeout seconds] [--host device] [--json]
  pitter session read <session ID> [--limit count] [--host device] [--json]
  pitter session stop <session ID> [--host device] [--json]
  pitter session close <session ID> [--stop] [--host device] [--json]
  pitter task start --agent agent [--pinned] --title title --body-file file|- [--worktree ID | --new name [--from worktreeID] [--base branch]]
                   [--model model [--effort effort]] [--host device] [--retry requestID] [--json]
                   [--terminal handle] [--group name] [--after taskID] [--nested] [--ticket PIT-12] [--gate question --option a --option b]
  pitter task group name [--body-file file|- [--interrupt]] [--json]
  pitter task gate taskID [--answer choice] [--json]
  pitter task note taskID --text "progress" [--json]
  pitter task inbox taskID [--json]
  pitter kibitzer lesson add --scope worktree|repo|bot|member --target ID --when condition --text reminder --evidence reference
                            [--cue signal] [--pitfall mistake --strategy alternative]
  pitter kibitzer lesson list
  pitter kibitzer lesson show ID
  pitter kibitzer lesson remove ID
  pitter kibitzer status
  pitter kibitzer enable --engine claude|codex --daily-tokens N
  pitter kibitzer disable
  pitter kibitzer exclude member|task ID
  pitter kibitzer include member|task ID
    Local only. Changes need approval in Pitter. Enabling sends matched task excerpts to the chosen model and can incur charges.
  pitter task list [--all] [--json]
  pitter task show <task ID> [--json]
  pitter task wait <task ID> [--timeout seconds] [--json]
  pitter task send <task ID> --body-file file|- [--interrupt] [--retry requestID] [--json]
  pitter task drop <task ID> [--json]
  pitter task stop <task ID> [--json]
  pitter task close <task ID> [--json]
  pitter task retry <task ID> [--agent agent] [--model model [--effort effort]] [--body-file file|-]
                   [--reopen] [--retry requestID] [--json]   (--retry continues the same request when its result is unknown)
                   (--reopen counts failed tries from zero again, only when the user asks for another try)
  pitter terminal report <claude|codex> <session ID>
  pitter terminal list [--host device] [--worktree ID] [--json]
  pitter terminal create --worktree ID [--title title] [--command command] [--host device] [--retry requestID] [--json]
  pitter terminal read <terminal ID> [--limit lines] [--screen | --history] [--host device] [--json]
  pitter terminal send <terminal ID> (--text text [--enter] | --enter | --interrupt) [--no-wait] [--host device] [--json]
  pitter terminal wait <terminal ID> [--for pattern] [--regex] [--screen] [--ended] [--state working|blocked|done|idle|error] [--timeout seconds] [--host device] [--json]
  pitter terminal close <terminal ID> [--host device] [--json]
  pitter browser create --name "name" [--ticket PIT-12] [--login example.com] [--json]
  pitter browser list [--ticket PIT-12] [--json]
  pitter browser run <space> [--file file|-]
  pitter browser login <space> example.com [--json]
  pitter browser handoff <space> --reason "reason" [--json]
  pitter browser wait <space> [--timeout seconds] [--json]
  pitter browser finish <space> [--keep] [--json]
  pitter computer handover --app app --reason "what the user needs to do" [--host device] [--json]
  pitter computer status [--host device] [--json]
  pitter computer stop|resume (local user confirmation required)
  pitter computer apps [--host device] [--json]
  pitter computer use [--read|--exec] --app app --reason "reason" [--host device] [--json]
  pitter computer open --app app [--host device] [--json]
  pitter computer windows --app app [--host device] [--json]
  pitter computer read --app app [--window ID] [--find text] [--element number] [--shot] [--host device] [--json]
  pitter computer wait --app app (--text text | --enabled text | --title text) [--window ID] [--timeout seconds] [--host device] [--json]
  pitter computer click --app app (--element number | --at x,y) [--button right|middle] [--count 2|3] [--with key]
  pitter computer action --app app --element number --name name
  pitter computer set --app app --element number (the value comes from standard input)
  pitter computer type --app app [--element number] (the text comes from standard input)
  pitter computer paste --app app (the text comes from standard input)
  pitter computer key --app app --key CmdOrCtrl+A
  pitter computer scroll --app app (--element number | --at x,y) --to up|down|left|right [--pages count]
  pitter computer drag --app app (--from number --to number | --from-at x,y --to-at x,y)
                      click through drag also accept [--window ID] [--front --reason "reason"] [--host device] [--json]
  pitter video studio open <episode.json> [--json]
  pitter video studio poll <episode.json> [--since seq] [--json]
  pitter video studio preview <episode.json> --revision rev --at seconds [--proposal id] [--json]
  pitter video studio propose <episode.json> --revision rev --actor name --target line|scene --index n --field field --value text [--json]
  pitter video studio cursor <episode.json> --actor name --at seconds --revision rev [--target line|scene --index n --field field --value text] [--json]
  pitter video studio mcp
  pitter video status [--json]
  pitter video schema [kind] [--json]
  pitter video check <episode.json> [--audio folder] [--deep] [--json]
  pitter video frame <episode.json> --at time --out file.png [--audio folder] [--final] [--json]
  pitter video shorts <episode.json> --from id --to id --out file.json [--audio folder] [--json]
  pitter video draft <episode.json> [--json]
  pitter video model <model.sculta> [--out file.glb] [--json]
  pitter video render <episode.json> [--out file.mp4] [--audio folder] [--final [--approve-review id]] [--wait [--timeout seconds]] [--json]
  pitter video remote <request.json> --host device-ID --worktree ID (--out new-file | --cancel) [--episode episode.json [--speaker ID] [--line ID]] [--json]
  pitter video storyboard <story.json> --out new-folder [--cast cast.json] [--json]
  pitter video production <episode.json> [--json]
  pitter video cues <job-id> [--json]
  pitter video retake <episode.json> --review <job-id> --line <id> --spoken <text> [--wait [--timeout seconds]] [--json]
  pitter video synthesize <episode.json> [--voice Yuna] [--rate 175] [--wait [--timeout seconds]] [--json]
  pitter video patch <episode.json> --take sentence.wav --line ID [--speaker ID] [--audio folder] [--wait [--timeout seconds]] [--json]
  pitter video split <episode.json> --take recording.wav [--speaker ID] [--wait [--timeout seconds]] [--json]
  pitter video jobs [--json]
  pitter video show <job ID> [--json]
  pitter video wait <job ID> [--timeout seconds] [--json]
  pitter video cancel <job ID> [--json]
  pitter game readAsset <project> <asset>
  pitter game patchAsset <project> <asset> <before> <after>
  pitter game inspect|detect|status|compile|console|shot|hierarchy <project>
  pitter game create <project> <actor> <shape> <name> <x,y,z>
  pitter game delete <project> <actor> <id> <stamp>
  pitter game material <project> <actor> <id> <stamp> '#RRGGBB' [metallic,smoothness]
  pitter game animation <project> <actor> <id> <stamp> position|rotation|scale <seconds> <x,y,z|remove>
  pitter game transform <project> <actor> <id> position|rotation|scale <x,y,z> <x,y,z>
  pitter game play <project> enter|exit
  pitter game test <project> EditMode|PlayMode
  pitter game build <project> <target>
  pitter scene list [--json]
  pitter scene save <folder> [--json]
  pitter scene shot <scene> [--view x,z,direction[,height[,angle]]] [--version version] [--out file.png] [--json]
  pitter scene pull <scene> [--to folder] [--version version] [--json]
  pitter design check <address> [--size 1440x900,390x844] [--wait-for target] [--design file] [--rule rule,…]
                      [--against result.json] [--out folder] [--json]
  pitter design check --space <space> --page p1 [same options]
  pitter capture screens [--json]
  pitter capture shot <screen> [--size 1440x900] [--lang ko|en] [--skin name] [--theme dark|light]
    [--steps file.json] [--out file.png|folder] [--json]
  pitter capture menu app|tray|page [--lang ko|en] [--json]
  pitter tool list [--json]
  pitter tool show <name> [--json]
  pitter tool save <folder> [--json]
  pitter tool pull <name> [--to folder] [--force] [--json]
  pitter tool run <name> [--timeout seconds] [-- arguments…]
  pitter goal start --file <path|-> [--ticket key] [--worktree id] [--member id] [--json]
  pitter goal list [--json]
  pitter goal show <id> [--json]
  pitter goal resume <id> [--json]
  pitter goal step <id> <n> --status doing|done|blocked|skipped [--note text] [--json]
  pitter goal evidence <id> <n> --kind test|command|diff|file|link|commit|note --ref text [--digest sha256] [--json]
  pitter goal verify <id> [--json]
  pitter profile list [--json]
  pitter profile show <id> [--json]
  pitter profile effective --member <id> [--json]
  pitter template list [--scope personal|workspace|project] [--json]
  pitter template show <name> [--scope scope] [--json]
  pitter template edit <name> [--scope scope] [--body-file file] [--lang ko|en] [--style brief|detailed] [--json]
  pitter template reset <name> [--scope scope] [--json]
  pitter drive ls [folder] [--page token]
  pitter drive search <folder> <name> [--page token]
  pitter drive info <id>
  pitter drive trash <id>
  pitter drive download <file-id> <local-path>
  pitter drive replace <file-id> <local-path>
  pitter drive upload <folder> <local-path>
  pitter drive mkdir <folder> <name>
  pitter drive move <id> <folder>
  pitter trends list [--json]
  pitter trends summary [--json]
  pitter trends on <country>... [--json]
  pitter trends off <country>... [--json]
  pitter trends refresh <country> [--json]
  pitter trends interval <minutes> [--json]
  pitter trends filters <country> [--include word]... [--exclude word]... [--json]
  pitter trends show [--geo country] [--purpose video|market] [--limit 1-50] [--summary] [--json]
  pitter knowledge list [--json]
  pitter knowledge sources <topic> [--json]
  pitter knowledge search <text> [--topic name-or-id] [--limit 1-20] [--json]
  pitter knowledge text <topic> <source-id> [--start N] [--end N] [--json]
  pitter knowledge refs list [--json]
  pitter knowledge refs search [text] [--set name] [--where key=value]... [--limit 1-20] [--json]
  pitter knowledge refs get <set> <id> [--json]
  pitter skills doctor [--mark-reviewed <name> [--model id]] [--json]
  pitter skills list
  pitter skills get <name>
  pitter update (only for a command installed on another device)
`

/** Session commands whose subcommand decides the exit code. The rest are lookups (lookup). */
const MESSAGES = new Map(Object.entries({ start, send, wait, read, stop, close }))

/** Commands that only work on the computer that has the app. */
const LOCAL = new Map(
  Object.entries({
    settings: { name: 'Settings', run: settings },
    usage: { name: 'Agent usage', run: agentUsage },
    goal: { name: 'Goal', run: goal },
    kibitzer: { name: 'Kibitzer', run: kibitzer },
    template: { name: 'Template', run: template },
    browser: { name: 'Browser', run: browser },
    trends: { name: 'Daily trends', run: trends },
    video: { name: 'Video', run: video },
    debug: { name: 'Debug', run: debug },
    project: { name: 'Project', run: project },
    game: { name: 'Game', run: game },
    scene: { name: '3D scene', run: scene },
    design: { name: 'UI check', run: design },
    capture: { name: 'capture', run: capture },
  }),
)

const One = z.object({ ticket: CliTicket })
const Many = z.object({ tickets: z.array(CliTicket) })

const line = (t: CliTicket) => `${t.key}  ${t.status}  ${flat(t.title)}  ${t.assignee ?? 'unassigned'}\n`

const detail = (t: CliTicket) =>
  [
    `${t.key}  ${flat(t.title)}`,
    `Status: ${t.status}`,
    `Assignee: ${t.assignee ?? 'unassigned'}`,
    ...(t.tag ? [`Tag: ${flat(t.tag)}`] : []),
    ...(t.issue ? ['Issue: ' + t.issue] : []),
    ...(t.link ? [`Link: ${flat(t.link)}`] : []),
    ...(t.body ? ['', t.body] : []),
    ...(t.comments ?? []).map((c) => flat(c.authorName ?? 'Comment') + ': ' + flat(c.body)),
  ].join('\n') + '\n'

function status(s: string | undefined): TicketStatus | undefined {
  if (s === undefined) return undefined
  const found = TICKET_STATUSES.find((x) => x === s)
  if (!found) throw new UsageError(`Unknown status: ${s}`)
  return found
}

export { key } from './args.js'
async function listTickets(argv: string[], io: Io) {
  const { values } = args(argv, { status: text, room: text, team: text, json }, 0)
  const only = status(values.status)
  const query = new URLSearchParams()
  if (only) query.set('status', only)
  if (values.room !== undefined) query.set('roomId', values.room)
  if (values.team !== undefined) query.set('teamId', values.team)
  const r = await call(io, 'GET', `/tickets${query.size ? '?' + query : ''}`, Many)
  if (values.json) io.out(`${JSON.stringify(r)}\n`)
  else io.out(r.tickets.map(line).join('') || 'No tickets.\n')
  return
}

async function activity(io: Io, id: string, after = '0', asJson = false) {
  const cursor = TicketEventCursor.safeParse(after)
  if (!cursor.success) throw new UsageError('Use an event number such as e41 with --after.')
  const page = await call(io, 'GET', '/tickets/' + id + '/events?after=' + cursor.data, TicketEventPage)
  if (asJson) return io.out(JSON.stringify(page) + '\n')
  for (const e of page.events) {
    const actor = flat(e.actor.name ?? (e.actor.kind === 'user' ? 'You' : 'Contributor'))
    const label = {
      made: 'Created ticket',
      edited: 'Edited ticket',
      status: 'Changed status',
      commented: 'Commented',
      linked: 'Changed link',
      reassigned: 'Changed assignee',
      dispatch: 'Updated bot assignment',
    }[e.kind]
    const value = e.data.body ?? e.data.title ?? (e.kind === 'status' || e.kind === 'linked' ? e.data.to : '')
    const detail = typeof value === 'string' && value ? '  ' + flat(value) : ''
    io.out(`e${e.id}  ${new Date(e.createdAt).toISOString()}  ${actor}  ${label}${detail}\n`)
  }
  if (!page.events.length) io.out('No new activity.\n')
  io.out(`${page.hasMore ? 'More events' : 'Check for updates'}: --after e${page.nextAfter}\n`)
}

async function ticket(command: string | undefined, argv: string[], io: Io): Promise<void> {
  const me = agentSessionId(io.env)
  const show = (asJson: boolean | undefined, t: CliTicket, human: (t: CliTicket) => string) =>
    io.out(asJson ? `${JSON.stringify({ ticket: t })}\n` : human(t))
  switch (command) {
    case 'list':
      return listTickets(argv, io)
    case 'events':
    case 'show': {
      const { values, positionals } = args(argv, { after: text, json }, 1)
      const id = key(positionals[0]!)
      if (command === 'events' || values.after !== undefined) return activity(io, id, values.after, values.json)
      const r = await call(io, 'GET', `/tickets/${id}`, One)
      return show(values.json, r.ticket, detail)
    }
    case 'import': {
      const { positionals, values } = args(argv, { json }, 1)
      return show(
        values.json,
        (await call(io, 'POST', '/tickets', One, await readIssue(io, positionals[0]!))).ticket,
        line,
      )
    }
    case 'comment': {
      const { values, positionals } = args(argv, { 'body-file': text, 'reply-to': text, json }, 1)
      const path = values['body-file']
      if (!path) throw new UsageError('--body-file is required.')
      const url = '/tickets/' + key(positionals[0]!) + '/comments'
      const body = await bodyText(path, io, 'The comment is empty.')
      return show(
        values.json,
        (await call(io, 'POST', url, One, { body, me, replyTo: values['reply-to'] })).ticket,
        line,
      )
    }
    case 'create': {
      const { values } = args(
        argv,
        { title: text, tag: text, assignee: text, status: text, room: text, team: text, 'body-file': text, json },
        0,
      )
      if (!values.title?.trim()) throw new UsageError('--title is required.')
      const path = values['body-file']
      const input: CliTicketCreate = {
        me,
        title: values.title,
        tag: values.tag,
        assignee: values.assignee,
        status: status(values.status),
        roomId: values.room,
        teamId: values.team,
        ...(path === undefined
          ? {}
          : { body: await bodyText(path, io, 'The body is empty, so no ticket was created.') }),
      }
      return show(values.json, (await call(io, 'POST', '/tickets', One, input)).ticket, line)
    }
    case 'update': {
      const { values, positionals } = args(argv, { status: text, link: text, tag: text, assignee: text, json }, 1)
      const to = status(values.status)
      if ([to, values.link, values.tag, values.assignee].every((x) => x === undefined))
        throw new UsageError('A ticket change is required.')
      const patch: CliTicketUpdate = {
        me,
        tag: values.tag,
        assignee: values.assignee,
        ...(to === undefined ? {} : { status: to }),
        ...(values.link === undefined ? {} : { link: values.link }),
      }
      const r = await call(io, 'PATCH', `/tickets/${key(positionals[0]!)}`, One, patch)
      return show(values.json, r.ticket, line)
    }
    default:
      throw new UsageError(`Unknown ticket command: ${command ?? '(none)'}`)
  }
}

async function skills(command: string | undefined, argv: string[], io: Io) {
  if (command === 'doctor') return doctor(argv, io)
  if (command === 'list') {
    args(argv, {}, 0)
    io.out(skillNames().join('\n') + '\n')
    return
  }
  if (command !== 'get') throw new UsageError(`Unknown skill command: ${command ?? '(none)'}`)
  const name = args(argv, {}, 1).positionals[0]!
  const guide = skillGuide(name)
  if (guide === undefined) {
    const { expected } = optionFix(name, skillNames())
    throw new UsageError(
      'Unknown skill: ' + name + (expected.length ? '. Expected ' + expected.join(' or ') + '.' : ''),
      { field: 'skill', got: name, expected },
    )
  }
  io.out(guide)
  if (/^(pitter|krill)-(team|work|document)$/.test(name)) io.out('\n' + (await skillDrafts(io)))
}

const standalone = new Map(Object.entries({ batch, install, update }))
const actions = new Map<string, (command: string | undefined, rest: string[], io: Io) => Promise<number>>(
  Object.entries({
    task,
    drive,
    archive,
    knowledge: async (command, rest, io) => {
      await knowledge(command, rest, io)
      return 0
    },
    terminal,
    computer,
    plan,
    tool: (command, rest, io) => tool(command, rest, io, io.exec),
    worktree: async (command, rest, io) => {
      if (command === 'sweep') return sweep(rest, io)
      await worktree(command, rest, io)
      return 0
    },
    'worktree-sweep': (command, rest, io) => sweep(command ? [command, ...rest] : rest, io),
  }),
)

/** The pitter command. 0 success, 1 failed to run (for design check, also when it found errors), 2 incorrect use, 3 waiting for the user's answer or the user is using the browser space. tool run gives the exit code of the tool. */
export async function run(argv: string[], io: Io): Promise<number> {
  return withCorrection(argv, io, dispatch)
}
async function dispatch(argv: string[], io: Io) {
  const [group = '', command, ...rest] = argv
  try {
    if ([group, command].some(isHelp)) throw new HelpAsked()
    if (group === 'export') return await exportChats(command, rest, io)
    if (teamEnabled(io)) {
      if (group === 'agent-team') return await agentTeam(argv.slice(1), io)
      await restrictTeamDelivery(argv, io)
    }
    const single = standalone.get(group)
    if (single) return await single(argv.slice(1), io)
    const message = group === 'session' ? MESSAGES.get(command ?? '') : undefined
    if (message) return await message(rest, io)
    const action = actions.get(group)
    if (action) return await action(command, rest, io)
    const local = LOCAL.get(group)
    if (local) {
      if (connectionFile(io))
        throw new CliError(`${local.name} commands work only on the computer that has the Pitter app.`)
      return await local.run(command, rest, io)
    }
    if (group === 'ticket') await ticket(command, rest, io)
    else if (group === 'profile') await profile(command, rest, io)
    else if (group === 'host') await host(command, rest, io)
    else if (group === 'session') await session(command, rest, io)
    else if (group === 'skills') await skills(command, rest, io)
    else throw new UsageError(group ? `Unknown command: ${group}` : 'A command is required.')
    return 0
  } catch (e) {
    return handleError(e, io, group)
  }
}
function handleError(e: unknown, io: Io, group?: string) {
  if (e instanceof HelpAsked) {
    io.out(USAGE + (teamEnabled(io) ? teamHelp : ''))
    return 0
  }
  if (e instanceof UsageError) {
    reportUsage(e, io, group ? undefined : USAGE)
    return 2
  }
  if (e instanceof CliError) {
    return reportFailure(e, io)
  }
  throw e
}
