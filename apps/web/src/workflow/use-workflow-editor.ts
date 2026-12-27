import { useEditorKeys } from './useEditorKeys.js'
import { reviewWarnings } from './review-family.js'
import { RUNNABLE, connectSteps, newNode, removeStep, unrunnable } from '@pitter/protocol'
import type {
  Member,
  NodeKind,
  Team,
  Workflow,
  WorkflowInput,
  WorkflowNode,
  WorkflowRun,
  WorkflowScope,
} from '@pitter/protocol'
import { useRef, useState } from 'react'
import type { MessageKey } from '../i18n/en.js'
import { displayWorkflow, originalLabels } from '../workflow/template-labels.js'
import { useI18n } from '../i18n/index.js'
import { type Selection } from './Canvas.js'
import type { DagControls } from './DagPanel.js'
import { useRunPanel } from './useRunPanel.js'

export const btn = {
  height: 32,
  padding: '0 12px',
  borderRadius: 8,
  fontSize: 12.5,
  border: '1px solid var(--line2)',
} as const

export type Props = {
  spaces?: { hostId: string; worktreeId: string; label: string }[]
  request?: string
  propose?: ((id: string, input: WorkflowInput, request: string) => Promise<WorkflowInput>) | undefined
  processes?: Workflow[]
  onSelectProcess?: (id: string) => void
  onCreateProcess?: (input: WorkflowInput) => Promise<void>
  onRemoveProcess?: () => Promise<void>
  initialRun?: string | undefined
  dag?: DagControls
  workflow: Workflow
  runs: WorkflowRun[]
  teams: Team[]
  runLinks?(run: WorkflowRun, leave: (go: () => void) => void): React.ReactNode
  onTicket?(id: string): void
  tickets?: (Pick<import('@pitter/protocol').Ticket, 'id' | 'assigneeId'> & { number?: number })[]
  members: Member[]
  onSave(input: WorkflowInput): Promise<void>
  onOn(on: boolean): Promise<void>
  onRun(): Promise<void>
  onDecide(runId: string, option: string): Promise<void>
  onCancelRun(runId: string): Promise<void>
  /** 범위·주인을 바꾼다(그 주인의 워크플로우를 연다). */
  onOwner(scope: WorkflowScope, ownerId: string): void
  onClose(): void
}

type Draft = Pick<Workflow, 'name' | 'nodes' | 'edges' | 'followUps' | 'chatRule'>

export function useWorkflowEditor(p: Props) {
  const { t, lang } = useI18n()
  const wf = displayWorkflow(lang, p.workflow, p.members)
  const [query, setQuery] = useState(p.request ?? '')
  const [notice, setNotice] = useState('')
  const revision = useRef(0)
  const [history, setHistory] = useState<(Draft | null)[]>([])
  const [rules, setRules] = useState(false)
  const [creating, setCreating] = useState(false)
  const [remove, setRemove] = useState(false)
  const processes = p.processes?.filter((w) => w.scope === wf.scope && w.ownerId === wf.ownerId)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [selection, setSelection] = useState<Selection>(null)
  // 고친 채 떠나려 할 때 Discard를 누르면 할 일(닫기·소유자 바꾸기).
  const [leave, setLeave] = useState<(() => void) | null>(null)
  const [busy, setBusy] = useState(false)
  const cur: Draft = draft ?? {
    name: wf.name,
    nodes: wf.nodes,
    edges: wf.edges,
    followUps: wf.followUps,
    chatRule: wf.chatRule,
  }
  const dirty = draft !== null
  const { runs, shownRun, assigneeId, panel, bar, startButton } = useRunPanel(p, dirty, btn)
  const blocked = unrunnable(wf)
  const blockedNow = unrunnable(cur)

  const edit = (f: (d: Draft) => Draft) => {
    setLeave(null)
    revision.current++
    setHistory((h) => [...h.slice(-39), draft])
    setDraft((d) =>
      f(d ?? { name: wf.name, nodes: wf.nodes, edges: wf.edges, followUps: wf.followUps, chatRule: wf.chatRule }),
    )
  }
  const patchNode = (id: string, patch: Partial<WorkflowNode>) =>
    edit((d) => ({ ...d, nodes: d.nodes.map((n) => (n.id === id ? { ...n, ...patch } : n)) }))
  const addNode = (kind: NodeKind, at?: { x: number; y: number }) => {
    if (!RUNNABLE.has(kind)) return
    const n = newNode(kind, t(`wf.kind.${kind}` as MessageKey), cur.nodes, at)
    if (kind === 'human.check') n.config = { ...n.config, prompt: t('wf.checkPrompt') }
    edit((d) => ({ ...d, nodes: [...d.nodes, n] }))
    setSelection({ node: n.id })
  }
  const connect = (from: string, to: string) => {
    if (connectSteps(cur, from, to) !== cur) edit((d) => connectSteps(d, from, to))
  }
  const removeNode = (id: string) => {
    edit((d) => removeStep(d, id))
    setSelection(null)
  }
  const removeEdge = (id: string) => {
    edit((d) => ({ ...d, edges: d.edges.filter((e) => e.id !== id) }))
    setSelection(null)
  }
  /** 고친 내용이 있으면 바로 하지 않고 Discard를 보여 준다. */
  const guard = (go: () => void) => (dirty && !leave ? setLeave(() => go) : go())
  const close = () => guard(p.onClose)
  const owner = (scope: WorkflowScope, id: string) => guard(() => p.onOwner(scope, id))
  const save = () => {
    setBusy(true)
    p.onSave({
      ...originalLabels(p.workflow, wf, { name: cur.name.trim() || wf.name, nodes: cur.nodes }),
      edges: cur.edges,
      ...(cur.chatRule === undefined ? {} : { chatRule: cur.chatRule }),
      ...(cur.followUps === undefined ? {} : { followUps: cur.followUps }),
    }).then(
      () => {
        setDraft(null)
        setHistory([])
        setNotice('')
        setBusy(false)
      },
      () => setBusy(false),
    )
  }

  useEditorKeys(creating || !!panel, selection, close, removeNode, removeEdge)
  const warnings = reviewWarnings({ ...wf, nodes: cur.nodes, edges: cur.edges }, p.teams, p.members, assigneeId)
  const node = selection && 'node' in selection ? cur.nodes.find((n) => n.id === selection.node) : undefined
  const edge = selection && 'edge' in selection ? cur.edges.find((e) => e.id === selection.edge) : undefined
  const team = wf.scope === 'team' ? p.teams.find((x) => x.id === wf.ownerId) : undefined
  const owners = wf.scope === 'team' ? p.teams.map((x) => ({ id: x.id, name: x.name })) : p.members
  const toScope = (scope: WorkflowScope) => {
    if (scope === wf.scope) return
    if (scope === 'member') {
      const id = team?.leadId ?? team?.memberIds[0] ?? p.members[0]?.id
      if (id) owner('member', id)
    } else {
      const id = p.teams.find((x) => x.memberIds.includes(wf.ownerId))?.id ?? p.teams[0]?.id
      if (id) owner('team', id)
    }
  }
  const insertVar = (v: string) => {
    if (!node) return
    const k = ['instructions', 'text', 'prompt', 'command', 'message'].find((x) => typeof node.config[x] === 'string')
    if (k) patchNode(node.id, { config: { ...node.config, [k]: `${String(node.config[k])}${v}` } })
  }

  return {
    warnings,
    p,
    t,
    lang,
    wf,
    query,
    setQuery,
    notice,
    setNotice,
    revision,
    history,
    setHistory,
    rules,
    setRules,
    creating,
    setCreating,
    remove,
    setRemove,
    processes,
    setDraft,
    selection,
    setSelection,
    leave,
    busy,
    setBusy,
    cur,
    dirty,
    runs,
    shownRun,
    panel,
    bar,
    startButton,
    blocked,
    blockedNow,
    edit,
    patchNode,
    addNode,
    connect,
    removeNode,
    removeEdge,
    guard,
    close,
    owner,
    save,
    node,
    edge,
    team,
    owners,
    toScope,
    insertVar,
  }
}

export type WorkflowEditorModel = ReturnType<typeof useWorkflowEditor>
