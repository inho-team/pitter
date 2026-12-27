import { proposalForm, workflowRules } from './WorkflowProposal.js'
import { btn, type Props, useWorkflowEditor, type WorkflowEditorModel } from './use-workflow-editor.js'
import { layers } from '../theme/layers.js'
import { FOLLOWUP_LIMIT, labelEdge, ticketKey } from '@pitter/protocol'
import type { NodeKind } from '@pitter/protocol'
import { displayWorkflow } from '../workflow/template-labels.js'
import { branchLabel } from '../workflow/labels.js'
import { CloseIcon } from '../theme/icons.js'
import { Canvas } from './Canvas.js'
import { Palette } from './Palette.js'
import { Properties } from './Properties.js'
import { ProcessDialog } from './ProcessDialog.js'
const seg = (on: boolean) =>
  ({
    height: 28,
    padding: '0 12px',
    borderRadius: 7,
    fontSize: 12.5,
    background: on ? 'var(--active)' : 'transparent',
    color: on ? 'var(--text)' : 'var(--text4)',
  }) as const
/**
 * Full-screen workflow editor (mockup sections 4.11 and 4.12).
 * 고치기 전에는 서버 값을 그대로 보이고, 고치면 사본(draft)을 든다. 저장하면 사본을 버린다.
 */
export function WorkflowEditor(props: Props) {
  const model = useWorkflowEditor(props)
  const { p, wf, creating, setCreating, cur, bar, team } = model
  const ticket = p.tickets?.find((k) => k.id === model.shownRun?.ticketId)
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={cur.name}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: layers.nested,
        padding:
          'env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)',
        background: 'var(--bg)',
        display: 'flex',
        flexDirection: 'column',
        color: 'var(--text)',
      }}
    >
      {workflowHeader(model)}
      {processNavigation(model)}
      {workflowRules(model)}
      {proposalForm(model)}
      {creating && p.onCreateProcess && (
        <ProcessDialog
          teams={p.teams}
          members={p.members}
          initial={
            wf.scope === 'team' && team?.leadId
              ? 'team:' + team.id
              : wf.scope === 'member'
                ? wf.ownerId
                : (team?.memberIds[0] ?? p.members[0]?.id ?? '')
          }
          onClose={() => setCreating(false)}
          onCreate={p.onCreateProcess}
        />
      )}
      {workflowCanvas(model)}
      {ticket?.number !== undefined && p.onTicket && (
        <button
          style={{ ...btn, alignSelf: 'flex-start', marginLeft: 16 }}
          onClick={() =>
            model.guard(() => {
              p.onClose()
              p.onTicket?.(ticket.id)
            })
          }
        >
          {ticketKey({ number: ticket.number })}
        </button>
      )}
      {model.shownRun &&
        p.runLinks?.(model.shownRun, (go) =>
          model.guard(() => {
            p.onClose()
            go()
          }),
        )}
      {bar}
    </div>
  )
}

function workflowHeader(model: WorkflowEditorModel) {
  const {
    p,
    t,
    wf,
    leave,
    busy,
    cur,
    dirty,
    startButton,
    blocked,
    blockedNow,
    edit,
    close,
    owner,
    save,
    owners,
    toScope,
  } = model
  return (
    <header
      className="titlebar"
      style={{
        height: 40,
        flex: 'none',
        display: 'flex',
        alignItems: 'center',
        gap: 10,
        borderBottom: '1px solid var(--line)',
        background: 'var(--panel)',
      }}
    >
      <button
        aria-label={t('wf.close')}
        title={t('wf.close')}
        onClick={close}
        style={{
          width: 32,
          height: 32,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          borderRadius: 8,
        }}
      >
        <CloseIcon size={16} />
      </button>
      <div style={{ display: 'flex', gap: 2, padding: 3, borderRadius: 9, border: '1px solid var(--line2)' }}>
        <button aria-pressed={wf.scope === 'team'} onClick={() => toScope('team')} style={seg(wf.scope === 'team')}>
          {t('wf.teams')}
        </button>
        <button
          aria-pressed={wf.scope === 'member'}
          onClick={() => toScope('member')}
          style={seg(wf.scope === 'member')}
        >
          {t('wf.agent')}
        </button>
      </div>
      <select
        aria-label={t('wf.owner')}
        value={wf.ownerId}
        onChange={(e) => owner(wf.scope, e.target.value)}
        style={{ ...btn, background: 'var(--bg)', color: 'var(--text)' }}
      >
        {owners.map((o) => (
          <option key={o.id} value={o.id}>
            {o.name}
          </option>
        ))}
      </select>
      <input
        aria-label={t('wf.name')}
        value={cur.name}
        maxLength={64}
        onChange={(e) => edit((d) => ({ ...d, name: e.target.value }))}
        style={{ ...btn, width: 220, background: 'var(--bg)', color: 'var(--text)', fontWeight: 600 }}
      />
      <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12.5 }}>
        <input
          type="checkbox"
          aria-label={t('wf.on')}
          checked={wf.on}
          disabled={dirty || (blocked.length > 0 && !wf.on)}
          onChange={(e) => void p.onOn(e.target.checked).catch(() => {})}
        />
        {t('wf.on')}
      </label>
      {blockedNow.length > 0 && (
        <span style={{ fontSize: 12, color: 'var(--redtext)' }}>
          {t('wf.notAvailable', { names: blockedNow.map((n) => n.title).join(', ') })}
        </span>
      )}
      <span style={{ flex: 1 }} />
      {leave && (
        <button onClick={leave} style={{ ...btn, color: 'var(--redtext)' }}>
          {t('wf.discard')}
        </button>
      )}
      {startButton}
      <button
        onClick={() => void p.onRun().catch(() => {})}
        disabled={dirty || blocked.length > 0}
        title={dirty ? t('wf.saveFirst') : undefined}
        style={btn}
      >
        {t('wf.testRun')}
      </button>
      <button
        onClick={save}
        disabled={!dirty || busy}
        style={{
          ...btn,
          border: 'none',
          background: 'var(--accent-fill)',
          color: 'var(--accent-on)',
          fontWeight: 600,
        }}
      >
        {t('wf.save')}
      </button>
    </header>
  )
}

function processNavigation(model: WorkflowEditorModel) {
  const { p, t, lang, wf, rules, setRules, setCreating, remove, setRemove, processes, cur, dirty, runs, edit, guard } =
    model
  return (
    <>
      {processes && (
        <nav
          aria-label={t('wf.processes')}
          style={{
            display: 'flex',
            gap: 10,
            padding: '8px 16px',
            background: 'var(--panel)',
            alignItems: 'center',
            borderBottom: '1px solid var(--line)',
            overflowX: 'auto',
            flexShrink: 0,
            whiteSpace: 'nowrap',
          }}
        >
          <b style={{ fontSize: 13 }}>{t('wf.processes')}</b>
          <select
            aria-label={t('wf.processes')}
            value={wf.id}
            style={{ ...btn, background: 'var(--bg)', color: 'var(--text)', maxWidth: 320 }}
            onChange={(e) => {
              const id = e.target.value
              guard(() => p.onSelectProcess?.(id))
            }}
          >
            {processes.map((w) => (
              <option key={w.id} value={w.id}>
                {!w.process ? t('wf.defaultProcess') + ' · ' : ''}
                {displayWorkflow(lang, w, p.members).name}
                {w.on ? ' ●' : ''}
              </option>
            ))}
          </select>
          <button
            style={{ ...btn, color: 'var(--purple)', fontWeight: 600 }}
            disabled={dirty}
            title={dirty ? t('wf.saveFirst') : undefined}
            onClick={() => setCreating(true)}
          >
            ＋ {t('wf.addProcess')}
          </button>
          <label
            style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12.5, cursor: 'pointer' }}
            title={t('wf.followHelp')}
          >
            <input
              type="checkbox"
              checked={cur.followUps !== false}
              onChange={(e) => {
                const followUps = e.target.checked
                edit((d) => ({ ...d, followUps }))
              }}
            />
            {t('wf.followAuto', { n: FOLLOWUP_LIMIT })}
          </label>
          <button
            style={{ ...btn, color: cur.chatRule?.trim() ? 'var(--purple)' : 'var(--text)' }}
            aria-expanded={rules}
            onClick={() => setRules(!rules)}
          >
            {t('wf.rules')}
            {cur.chatRule?.trim() ? ' ●' : ''}
          </button>
          {wf.process && (
            <button
              style={{ ...btn, marginLeft: 'auto', color: 'var(--redtext)' }}
              disabled={dirty || wf.on || runs.some((r) => ['running', 'waiting'].includes(r.status))}
              onClick={() => (remove ? void p.onRemoveProcess?.().catch(() => setRemove(false)) : setRemove(true))}
            >
              {t(remove ? 'wf.confirmRemove' : 'wf.removeProcess')}
            </button>
          )}
          {remove && (
            <button style={btn} onClick={() => setRemove(false)}>
              {t('member.cancel')}
            </button>
          )}
        </nav>
      )}
    </>
  )
}

function workflowCanvas(model: WorkflowEditorModel) {
  const {
    p,
    t,
    wf,
    selection,
    setSelection,
    cur,
    shownRun,
    panel,
    edit,
    patchNode,
    addNode,
    connect,
    removeNode,
    removeEdge,
    node,
    edge,
    insertVar,
  } = model
  return (
    <div style={{ flex: 1, minHeight: 0, display: 'flex' }}>
      {panel ?? (
        <>
          <Palette onAdd={(k) => addNode(k)} {...(node ? { onVariable: insertVar } : {})} />
          <Canvas
            warnings={model.warnings}
            nodes={cur.nodes}
            edges={cur.edges}
            members={p.members}
            steps={shownRun?.steps ?? {}}
            selection={selection}
            onSelect={setSelection}
            onMove={(id, x, y) => patchNode(id, { x, y })}
            onConnect={connect}
            onDropKind={(k, x, y) => addNode(k as NodeKind, { x, y })}
          />
          {node && (
            <Properties
              warning={model.warnings.get(node.id)}
              spaces={p.spaces}
              key={node.id}
              node={node}
              nodes={cur.nodes}
              edges={cur.edges}
              members={p.members}
              teams={p.teams}
              scope={wf.scope}
              onPatch={(patch) => patchNode(node.id, patch)}
              onConfig={(config) => patchNode(node.id, { config })}
              onConnect={(to) => connect(node.id, to)}
              onEdgeLabel={(id, label) => edit((d) => labelEdge(d, id, label))}
              onRemoveEdge={removeEdge}
              onDelete={() => removeNode(node.id)}
            />
          )}
          {edge && (
            <aside
              aria-label={t('wf.properties')}
              style={{
                flex: '0 0 300px',
                boxSizing: 'border-box',
                borderLeft: '1px solid var(--line)',
                background: 'var(--panel)',
                padding: 16,
                display: 'flex',
                flexDirection: 'column',
                gap: 12,
                fontSize: 13,
              }}
            >
              <span style={{ fontWeight: 600 }}>
                {t('wf.edge', {
                  from: cur.nodes.find((n) => n.id === edge.from)?.title ?? edge.from,
                  to: cur.nodes.find((n) => n.id === edge.to)?.title ?? edge.to,
                })}
              </span>
              {edge.label && (
                <span style={{ color: 'var(--muted)' }}>
                  {branchLabel(
                    t,
                    cur.nodes.find((n) => n.id === edge.from),
                    edge.label,
                  )}
                </span>
              )}
              <button onClick={() => removeEdge(edge.id)} style={{ ...btn, color: 'var(--redtext)' }}>
                {t('wf.removeEdge')}
              </button>
            </aside>
          )}
        </>
      )}
    </div>
  )
}
