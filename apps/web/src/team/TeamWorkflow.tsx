import { useEffect, useState } from 'react'
import type { Member, Team, Workflow } from '@pitter/protocol'
import { usePitter, type PitterStore } from '../api/store.js'
import { useI18n } from '../i18n/index.js'
import { TextArea, TextInput } from '../theme/field.js'
import { Select } from '../theme/pick.js'
import { ProcessDialog } from '../workflow/ProcessDialog.js'
import { displayWorkflow } from '../workflow/template-labels.js'
import { useRunPanel } from '../workflow/useRunPanel.js'

type Props = { store: PitterStore; team: Team; teams: Team[]; members: Member[]; close(): void }

export function TeamWorkflow({ store, team, teams, members, close }: Props) {
  const { t, lang } = useI18n()
  const workflows = usePitter(store, (s) => s.workflows)
  const flows = workflows.filter((w) => w.scope === 'team' && w.ownerId === team.id)
  const base = flows.find((w) => !w.process)
  const [selected, select] = useState<string>()
  const flow = flows.find((w) => w.id === selected) ?? base
  const [creating, create] = useState(false)
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    if (base) return
    let current = true
    void store.ensureWorkflow('team', team.id).catch((e) => {
      if (current) setError(String(e))
    })
    return () => {
      current = false
    }
  }, [store, team.id, base, retry])
  if (!flow)
    return (
      <div className="ui-form" role="status">
        {error ? (
          <>
            <span>{error}</span>
            <button
              className="ui-btn"
              onClick={() => {
                setError('')
                setRetry(retry + 1)
              }}
            >
              {t('offline.retry')}
            </button>
          </>
        ) : (
          '…'
        )}
      </div>
    )
  return (
    <div className="ui-form">
      <div className="ui-line">
        <Select
          aria-label={t('wf.processes')}
          value={flow.id}
          onChange={select}
          options={flows.map((w) => ({
            value: w.id,
            label: displayWorkflow(lang, w, members).name,
            ...(!w.process ? { sub: t('wf.defaultProcess') } : {}),
          }))}
        />
        <button className="ui-btn" onClick={() => create(true)}>
          {t('wf.addProcess')}
        </button>
      </div>
      {creating && (
        <ProcessDialog
          teams={teams}
          members={members}
          initial={'team:' + team.id}
          onClose={() => create(false)}
          onCreate={async (input) => {
            await store.addProcess('team', team.id, input, false)
            select(store.get().workflows.findLast((w) => w.scope === 'team' && w.ownerId === team.id && w.process)?.id)
            create(false)
          }}
        />
      )}
      <WorkflowFields key={flow.id} raw={flow} store={store} members={members} close={close} />
    </div>
  )
}

function WorkflowFields({
  raw,
  store,
  members,
  close,
}: Pick<Props, 'store' | 'members' | 'close'> & { raw: Workflow }) {
  const { t, lang } = useI18n()
  const flow = displayWorkflow(lang, raw, members)
  const [name, setName] = useState(flow.name)
  const [rule, setRule] = useState(flow.chatRule ?? '')
  const [confirm, setConfirm] = useState(false)
  const [busy, setBusy] = useState(false)
  const runs = usePitter(store, (s) => s.runs)
  const dirty = name !== flow.name || rule !== (flow.chatRule ?? '')
  const { ask, bar } = useRunPanel(
    { workflow: flow, runs, onDecide: store.decideRun, onCancelRun: store.cancelRun },
    dirty,
  )
  const act = async (run: () => Promise<void>) => {
    setBusy(true)
    try {
      await run()
    } catch {
      /* flowsCall reports the error. */
    } finally {
      setBusy(false)
    }
  }
  const save = async () => {
    const next = name.trim()
    await store.saveWorkflow(flow.id, {
      name: next === flow.name ? raw.name : next,
      nodes: raw.nodes,
      edges: raw.edges,
      ...(raw.followUps === undefined ? {} : { followUps: raw.followUps }),
      ...(raw.chatRule === undefined && !rule.trim() ? {} : { chatRule: rule.trim() }),
    })
    setName(next)
    setRule(rule.trim())
  }
  const canvas = async () => {
    if (dirty) await save()
    if (flow.process) store.selectProcess(flow.id)
    else await store.openWorkflow('team', flow.ownerId)
    close()
  }
  const canMatch =
    flow.nodes.some((n) => n.kind === 'trigger.manual' || n.kind === 'trigger.schedule') &&
    flow.nodes.some((n) => n.kind.startsWith('agent.'))
  return (
    <>
      {ask}
      <TextInput label={t('wf.name')} value={name} onChange={setName} maxLength={64} required />
      <label className="ui-check">
        <input
          type="checkbox"
          checked={flow.on}
          disabled={busy || dirty}
          onChange={() => void act(() => store.setWorkflowOn(flow.id, !flow.on))}
        />
        {t('wf.on')}
      </label>
      <div>
        <strong>{t('wf.startWhen')}</strong>
        {flow.nodes
          .filter((n) => n.kind.startsWith('trigger.'))
          .map((n) => (
            <p key={n.id}>
              {t(`wf.kind.${n.kind}`)} {n.sub}
            </p>
          ))}
      </div>
      <TextArea
        label={t('wf.rules')}
        hint={t(canMatch ? 'wf.ruleHelp' : 'wf.ruleBlocked')}
        value={rule}
        maxLength={800}
        rows={2}
        onChange={setRule}
      />
      <div>
        <strong>{t('wf.steps')}</strong>
        <ol>
          {flow.nodes
            .filter((n) => !n.kind.startsWith('trigger.'))
            .map((n) => (
              <li key={n.id}>
                {n.title} <small>{n.sub}</small>
              </li>
            ))}
        </ol>
      </div>
      <div className="ui-line" style={{ flexWrap: 'wrap' }}>
        {flow.process && (
          <button
            className="ui-btn danger"
            disabled={busy}
            onClick={() => (confirm ? void act(() => store.removeProcess(flow.id)) : setConfirm(true))}
          >
            {t(confirm ? 'wf.confirmRemove' : 'wf.removeProcess')}
          </button>
        )}
        <button className="ui-btn" disabled={busy || !name.trim()} onClick={() => void act(canvas)}>
          {t('room.canvas')}
        </button>
        <button className="ui-btn" disabled={busy || dirty} onClick={() => void act(() => store.runWorkflow(flow.id))}>
          {t('wf.testRun')}
        </button>
        <button className="ui-btn primary" disabled={busy || !name.trim() || !dirty} onClick={() => void act(save)}>
          {t('wf.save')}
        </button>
      </div>
      {bar}
    </>
  )
}
