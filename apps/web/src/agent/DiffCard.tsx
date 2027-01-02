import { chatDiff, patchPreview, type AgentItem } from '@pitter/protocol'
import { ChevronRight, FileMinus2, FilePen, FilePlus2 } from 'lucide-react'
import { Component, useEffect, useMemo, useState } from 'react'
import { useI18n } from '../i18n/index.js'
import { ChatFile } from './ChatFiles.js'
import { chatFileTarget } from './remark-chat-files.js'
import './diff-card.css'

export class PatchBody extends Component<{ text: string }> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  render() {
    const { text } = this.props
    if (!this.state.failed) return <PatchLines text={text} />
    return (
      <pre className="chat-patch mono" data-scroll-x="">
        {text}
      </pre>
    )
  }
}

function PatchLines({ text }: { text: string }) {
  const { t } = useI18n()
  const [full, setFull] = useState(false)
  const { lines, more } = patchPreview(text, full)
  return (
    <>
      <pre className="chat-patch mono" data-scroll-x="">
        {lines.map((line, index) => (
          <span key={index} data-tone={line.tone}>
            <span aria-hidden="true">{line.old}</span>
            <span aria-hidden="true">{line.next}</span>
            <span>{line.text}</span>
          </span>
        ))}
      </pre>
      {more && (
        <button type="button" onClick={() => setFull(true)}>
          {t('agent.diffFull')}
        </button>
      )}
    </>
  )
}

function CopyPatch({ raw }: { raw: string }) {
  const { t } = useI18n()
  const [state, setState] = useState<'copy' | 'copied' | 'copyFailed'>('copy')
  useEffect(() => {
    if (state === 'copy') return
    const timer = window.setTimeout(() => setState('copy'), 2000)
    return () => window.clearTimeout(timer)
  }, [state])
  async function copy() {
    try {
      await navigator.clipboard.writeText(raw)
      setState('copied')
    } catch {
      setState('copyFailed')
    }
  }
  return (
    <button type="button" aria-live="polite" title={t('agent.copyDiff')} onClick={copy}>
      {state === 'copy' ? t('agent.copyDiff') : t(`agent.code.${state}`)}
    </button>
  )
}

export function DiffCard({ item }: { item: AgentItem }) {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  const { path, text, added, removed, deleted, created } = useMemo(() => chatDiff(item), [item])
  const Icon = deleted ? FileMinus2 : created ? FilePlus2 : FilePen
  const label = t('agent.diff', { path })
  const target = deleted ? undefined : chatFileTarget(path)
  return (
    <div className="chat-diff">
      <div className="chat-diff-head">
        {text && (
          <button type="button" aria-label={label} aria-expanded={open} onClick={() => setOpen(!open)}>
            <ChevronRight size={16} />
          </button>
        )}
        <Icon size={16} aria-hidden="true" />
        <span className="mono">
          {target ? (
            <ChatFile target={target} detected>
              {path}
            </ChatFile>
          ) : (
            path || label
          )}
        </span>
        <span style={{ color: 'var(--green)' }}>+{added}</span>
        <span style={{ color: 'var(--redtext)' }}>−{removed}</span>
        {text && <CopyPatch raw={item.text!} />}
      </div>
      {text && open && <PatchBody text={text} />}
    </div>
  )
}
