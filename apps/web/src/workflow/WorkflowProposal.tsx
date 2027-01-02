import type { WorkflowNode } from '@pitter/protocol'
import { errorMessage } from '../api/api-failure.js'
import type { WorkflowEditorModel } from './use-workflow-editor.js'

export function workflowRules(model: WorkflowEditorModel) {
  const { t, rules, cur, edit } = model
  return (
    <>
      {rules && (
        <div
          style={{
            display: 'grid',
            gap: 6,
            padding: '10px 18px',
            borderBottom: '1px solid var(--line)',
            background: 'var(--panel)',
          }}
        >
          <textarea
            aria-label={t('wf.rules')}
            maxLength={800}
            rows={2}
            placeholder={t('wf.ruleHint')}
            value={cur.chatRule ?? ''}
            style={{
              background: 'var(--bg)',
              color: 'var(--text)',
              font: 'inherit',
              fontSize: 13,
              border: '1px solid var(--ui-line)',
              borderRadius: 8,
              padding: 9,
              resize: 'vertical',
            }}
            onChange={(e) => {
              const chatRule = e.target.value
              edit((d) => ({ ...d, chatRule }))
            }}
          />
          <small style={{ color: 'var(--text3)' }}>
            {t(
              cur.nodes.some((n) => n.kind === 'trigger.manual' || n.kind === 'trigger.schedule') &&
                cur.nodes.some((n) => n.kind.startsWith('agent.'))
                ? 'wf.ruleHelp'
                : 'wf.ruleBlocked',
            )}
          </small>
        </div>
      )}
    </>
  )
}

/** The step to open after a proposal: the one it added, otherwise the one it reworded or reassigned. */
function proposedStep(before: WorkflowNode[], after: WorkflowNode[]) {
  const old = new Map(before.map((n) => [n.id, n]))
  // The reply orders properties differently and moves steps down to make room, so compare only the content.
  const content = ({ kind, title, sub, config }: WorkflowNode) => JSON.stringify([kind, title, sub, config])
  return after.find((n) => !old.has(n.id)) ?? after.find((n) => content(n) !== content(old.get(n.id)!))
}

export function proposalForm(model: WorkflowEditorModel) {
  const {
    p,
    t,
    wf,
    query,
    setQuery,
    notice,
    setNotice,
    revision,
    history,
    setHistory,
    setDraft,
    setSelection,
    busy,
    setBusy,
    cur,
    edit,
  } = model
  return (
    <>
      {p.propose && (
        <form
          style={{
            display: 'flex',
            gap: 8,
            alignItems: 'center',
            padding: '8px 14px',
            borderBottom: '1px solid var(--line2)',
          }}
          onSubmit={async (e) => {
            e.preventDefault()
            if (!query.trim() || busy || !p.propose) return
            setBusy(true)
            setNotice(t('wf.drafting'))
            try {
              const version = revision.current
              const next = await p.propose(wf.id, cur, query)
              if (version !== revision.current) throw new Error(t('wf.changedCanvas'))
              const changed = proposedStep(cur.nodes, next.nodes)
              edit(() => next)
              setSelection(changed ? { node: changed.id } : null)
              setQuery('')
              setNotice(t('wf.reviewSave'))
            } catch (err) {
              setNotice(err instanceof Error ? errorMessage(err) : t('wf.checkRequest'))
            } finally {
              setBusy(false)
            }
          }}
        >
          <input
            aria-label={t('wf.editChat')}
            maxLength={2000}
            className="ui-input small"
            style={{ flex: 1, minWidth: 80 }}
            placeholder={t('wf.editExample')}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <button className="ui-btn small" disabled={busy || !query.trim()}>
            {t('wf.proposeChanges')}
          </button>
          <button
            className="ui-btn small"
            type="button"
            disabled={busy || !history.length}
            onClick={() => {
              setDraft(history.at(-1) ?? null)
              setHistory(history.slice(0, -1))
              setSelection(null)
              setNotice('')
            }}
          >
            {t('wf.undoChange')}
          </button>
          {notice && <small role="status">{notice}</small>}
        </form>
      )}
    </>
  )
}
