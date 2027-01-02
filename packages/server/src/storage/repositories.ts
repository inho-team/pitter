import { tables as replicatedTables } from './replica-state.js'
import type { Replica } from './replica.js'
import { ticketEvents } from './ticket-events.js'
import type { DatabaseSync } from 'node:sqlite'
import type {
  Lesson,
  Team,
  Member,
  Ticket,
  Workflow,
  WorkflowRun,
  ReviewNote,
  AssistantBinding,
  Scene,
  VideoJob,
  PaperTrade,
} from '@pitter/protocol'
import type {
  SavedAnswer,
  SavedConnection,
  SavedDatabase,
  SavedHostKey,
  SavedMailAccount,
  SavedMailSecret,
  SavedSecrets,
  SavedSessionMark,
  SavedTask,
  SavedTool,
  SavedToolFiles,
  SavedTransfer,
  SavedTransferPlan,
} from './records.js'

const localTables = [
  'lessons',
  'counters',
  'workflow_runs',
  'notes',
  'tasks',
  'session_marks',
  'assistant',
  'assistant_home',
  'daemons',
  'computer_app_policies',
  'computer_links',
  'cli_devices',
  'cli_terminals',
  'push_subscriptions',
  'device_locks',
  'bot_tools',
  'bot_tool_versions',
  'video_jobs',
  'scenes',
  'connections',
  'connection_secrets',
  'connection_host_keys',
  'transfers',
  'transfer_plans',
  'mail_accounts',
  'mail_secrets',
  'paper_trades',
] as const

type RecordStore = [table: (typeof localTables)[number]] | [table: (typeof replicatedTables)[number], sync: Replica]

// Items created in the same millisecond are returned in insertion order. ids are random, so they cannot be used for ordering.
function records<T>(db: DatabaseSync, ...store: RecordStore) {
  const [table] = store
  const allowed = store.length === 2 ? replicatedTables : localTables
  if (!allowed.some((name) => name === table)) throw new Error('Unsupported record table')
  const sync = store.length === 2 ? store[1].local.bind(store[1], store[0]) : undefined
  const list = db.prepare(`SELECT value FROM ${table} ORDER BY created_at, rowid`)
  const save = db.prepare(`INSERT INTO ${table}(id,value,created_at) VALUES (?,?,?)
    ON CONFLICT(id) DO UPDATE SET value=excluded.value, created_at=excluded.created_at`)
  const remove = db.prepare(`DELETE FROM ${table} WHERE id=?`)
  return {
    list: (): T[] => list.all().map((row) => JSON.parse(row.value as string) as T),
    save(id: string, value: T, at: number) {
      const json = JSON.stringify(value)
      if (sync)
        sync(id, json, () => {
          save.run(id, json, at)
        })
      else save.run(id, json, at)
    },
    delete(id: string) {
      if (sync)
        sync(id, undefined, () => {
          remove.run(id)
        })
      else remove.run(id)
    },
  }
}

export function repositories(db: DatabaseSync, sync: Replica) {
  return {
    lessons: records<Lesson>(db, 'lessons'),
    teams: records<Team>(db, 'teams', sync),
    members: records<Member>(db, 'members', sync),
    ticketEvents: ticketEvents(db),
    tickets: records<Ticket>(db, 'tickets', sync),
    counters: records<{ id: string; next: number }>(db, 'counters'),
    workflows: records<Workflow>(db, 'workflows', sync),
    workflowRuns: records<WorkflowRun>(db, 'workflow_runs'),
    notes: records<ReviewNote>(db, 'notes'),
    tasks: records<SavedTask>(db, 'tasks'),
    sessionMarks: records<SavedSessionMark>(db, 'session_marks'),
    assistant: records<AssistantBinding>(db, 'assistant'),
    assistantHome: records<string>(db, 'assistant_home'),
    daemons: records<unknown>(db, 'daemons'),
    computerPolicies: records<{ hostId: string; rules: import('@pitter/protocol').ComputerPolicy[] }>(
      db,
      'computer_app_policies',
    ),
    computerLinks: records<unknown>(db, 'computer_links'),
    cliDevices: records<unknown>(db, 'cli_devices'),
    cliTerminals: records<unknown>(db, 'cli_terminals'),
    pushSubscriptions: records<unknown>(db, 'push_subscriptions'),
    deviceLocks: records<unknown>(db, 'device_locks'),
    botTools: records<SavedTool>(db, 'bot_tools'),
    botToolVersions: records<SavedToolFiles>(db, 'bot_tool_versions'),
    videoJobs: records<VideoJob>(db, 'video_jobs'),
    scenes: records<Scene>(db, 'scenes'),
    connections: records<SavedConnection | SavedDatabase>(db, 'connections'),
    connectionSecrets: records<SavedSecrets>(db, 'connection_secrets'),
    connectionHostKeys: records<SavedHostKey>(db, 'connection_host_keys'),
    transfers: records<SavedTransfer>(db, 'transfers'),
    transferPlans: records<SavedTransferPlan>(db, 'transfer_plans'),
    mailAccounts: records<SavedMailAccount>(db, 'mail_accounts'),
    mailSecrets: records<SavedMailSecret>(db, 'mail_secrets'),
    paperTrades: records<PaperTrade>(db, 'paper_trades'),
    knowledgeAnswers: records<SavedAnswer>(db, 'knowledge_answers', sync),
  }
}
