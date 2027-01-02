import type { AgentItem } from '@pitter/protocol'
import { ChevronDown, ChevronUp, Loader2, ShieldQuestion } from 'lucide-react'
import { useId, useLayoutEffect, useRef, useState } from 'react'
import { useI18n } from '../i18n/index.js'
import './approval.css'

type Edits = NonNullable<NonNullable<AgentItem['activity']>['edits']>
/** The files to change. Totals are left out while any file is counted only in part. */
function countedFiles(item: AgentItem): Edits {
  const edits = item.activity?.edits ?? []
  return edits.some((edit) => edit.partial) ? [] : edits
}
/** A detail that only repeats the file names adds nothing below the list of files. */
function namesOnly(detail: string | undefined, files: Edits) {
  return !!files.length && !!detail?.split('\n').every((line) => files.some((file) => file.path === line.trim()))
}

export function ApprovalCard({
  item,
  approval,
  disabled,
  mobile,
  onApprove,
}: {
  item: AgentItem
  approval: NonNullable<AgentItem['approval']>
  disabled: boolean
  mobile: boolean
  onApprove(itemId: string, revision: number, optionId: string): void | Promise<boolean>
}) {
  const { t } = useI18n()
  const [collapsed, setCollapsed] = useState(false)
  const [submitted, setSubmitted] = useState<string | null>(null)
  const [open, setOpen] = useState(false)
  const [clipped, setClipped] = useState(false)
  const detail = useRef<HTMLPreElement>(null)
  const detailId = useId()
  const clamp = approval.state === 'pending' && !open && typeof ResizeObserver !== 'undefined'
  const { description, reason, requiredPath } = approval
  useLayoutEffect(() => {
    const el = detail.current
    if (!el || !clamp) return
    const measure = () => setClipped(el.scrollHeight > el.clientHeight + 1)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [approval.detail, collapsed, clamp])
  const choose = async (id: string, button: HTMLButtonElement) => {
    if (disabled || submitted !== null) return
    const doc = button.ownerDocument
    const pane = !mobile && doc.activeElement === button && button.closest('[data-agent-pane]')
    setSubmitted(id)
    const failed = (await onApprove(item.id, item.revision, id)) === false
    if (failed) setSubmitted(null)
    if (!pane) return
    requestAnimationFrame(() => {
      if (!pane.isConnected || (doc.activeElement !== doc.body && doc.activeElement !== button)) return
      const next = pane.querySelector<HTMLButtonElement>('.approval-actions button:enabled')
      const composer = pane.querySelector<HTMLTextAreaElement>('[data-composer] textarea')
      if (failed && button.isConnected) button.focus()
      else (next ?? composer)?.focus()
    })
  }
  const pending = approval.state === 'pending'
  const selected = approval.options.find((o) => o.id === approval.selected)?.label ?? approval.selected
  const files = countedFiles(item)
  const listed = namesOnly(approval.detail, files)
  const details = () =>
    !collapsed && (
      <>
        {description && (
          <p className="approval-context" dir="auto">
            {description}
          </p>
        )}
        {reason && (
          <p className="approval-context">
            <strong>{t('agent.approvalReason')}:</strong> {reason}
          </p>
        )}
        {requiredPath && (
          <p className="approval-context">
            <strong>{t('agent.approvalPath')}:</strong> <code style={{ marginInlineStart: 4 }}>{requiredPath}</code>
          </p>
        )}
        {files.length > 0 && (
          <ul className="approval-files mono">
            {files.map((change, i) => (
              <li key={i}>
                <span>{change.path}</span>
                <span style={{ color: 'var(--green)' }}>+{change.added}</span>
                <span style={{ color: 'var(--redtext)' }}>−{change.removed}</span>
              </li>
            ))}
          </ul>
        )}
        {approval.detail && !listed && (
          <pre ref={detail} id={detailId} dir="auto" data-clamp={clamp || undefined}>
            {approval.detail}
          </pre>
        )}
      </>
    )
  const header = () => (
    <div className="approval-header">
      <ShieldQuestion size={14} aria-hidden />
      <p>{approval.title}</p>
      {(approval.detail || description || reason || requiredPath || pending) && (
        <button
          type="button"
          aria-label={t(collapsed ? 'agent.expandApproval' : 'agent.collapseApproval')}
          aria-expanded={!collapsed}
          onClick={() => setCollapsed(!collapsed)}
        >
          {collapsed ? <ChevronDown size={14} /> : <ChevronUp size={14} />}
        </button>
      )}
    </div>
  )
  return (
    <div
      className="approval-card"
      role="group"
      aria-label={approval.title}
      data-item="approval"
      data-pending={pending || undefined}
      data-mobile={mobile || undefined}
    >
      {header()}
      {details()}
      {pending ? (
        !collapsed &&
        (approval.options.length > 0 || clipped) && (
          <div className="approval-actions">
            {approval.options.map((o, i) => (
              <button
                type="button"
                key={o.id}
                disabled={disabled || submitted !== null}
                aria-busy={submitted === o.id || undefined}
                aria-describedby={approval.detail && !listed ? detailId : undefined}
                data-destructive={o.destructive || undefined}
                data-primary={
                  (!o.destructive && i === 0 && /^(allow|allow_once|accept|approve|yes)$/i.test(o.intent)) || undefined
                }
                onClick={(event) => void choose(o.id, event.currentTarget)}
              >
                {submitted === o.id && <Loader2 size={14} aria-hidden />} {o.label}
              </button>
            ))}
            {approval.detail && (clipped || open) && (
              <button
                type="button"
                className="approval-details"
                aria-controls={detailId}
                aria-expanded={open}
                onClick={() => setOpen(!open)}
              >
                {t('agent.approvalDetails')}
                {open ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
              </button>
            )}
          </div>
        )
      ) : (
        <div className="approval-answer">{t('agent.answered', { option: selected ?? '' })}</div>
      )}
    </div>
  )
}
