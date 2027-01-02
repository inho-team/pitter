import { ChevronRight, X } from 'lucide-react'
import { useState } from 'react'
import { cleanPatch, type PullRequest, type TurnSummary } from '@pitter/protocol'
import { PatchBody } from './DiffCard.js'
import { useI18n } from '../i18n/index.js'
import { usePitterSettings } from '../settings/SettingsProvider.js'
import { Link } from './Link.js'
import './turn-activity.css'

function FilePatch({ patches, children }: { patches: string[]; children: React.ReactNode }) {
  const [open, setOpen] = useState(false)
  return (
    <details open={open}>
      <summary
        aria-expanded={open}
        onClick={(event) => {
          event.preventDefault()
          setOpen(!open)
        }}
      >
        {children}
      </summary>
      {open && <PatchBody text={cleanPatch(patches.join('\n'))} />}
    </details>
  )
}

function Counts({ added, removed }: { added: number; removed: number }) {
  return (
    <span className="turn-counts">
      <span style={{ color: 'var(--green)' }}>+{added}</span>{' '}
      <span style={{ color: 'var(--redtext)' }}>−{removed}</span>
    </span>
  )
}
function HideButton({ label, hide }: { label: string; hide(): void }) {
  return (
    <button type="button" className="icon-btn" aria-label={label} title={label} onClick={hide}>
      <X size={14} />
    </button>
  )
}
export function TurnActivity({ summary, pr }: { summary: TurnSummary; pr: PullRequest | undefined }) {
  const { t } = useI18n()
  const { settings, patch } = usePitterSettings()
  const [all, setAll] = useState(false)
  const [open, setOpen] = useState(false)
  const files = [...summary.files.values()]
  const changes = files.length > 0 && settings.nativeChatTurnDiffSummary
  const opened = summary.opened.size > 0 && settings.nativeChatOpenedPullRequests
  if (!changes && !opened) return null
  return (
    <div className="turn-activity">
      {changes && (
        <section>
          <header>
            <button type="button" className="turn-files" aria-expanded={open} onClick={() => setOpen(!open)}>
              <ChevronRight size={14} aria-hidden="true" />
              {t('agent.changes', { count: files.length })}
              <Counts
                added={files.reduce((n, f) => n + f.added, 0)}
                removed={files.reduce((n, f) => n + f.removed, 0)}
              />
            </button>
            <HideButton label={t('agent.hideChanges')} hide={() => void patch({ nativeChatTurnDiffSummary: false })} />
          </header>
          {files.some((f) => f.partial) && <small>{t('agent.partial')}</small>}
          {open &&
            files.slice(0, all ? files.length : 5).map((file) => {
              const line = (
                <>
                  <span>{file.path}</span>
                  {file.deleted && <small>{t('agent.deleted')}</small>}
                  <Counts {...file} />
                </>
              )
              return file.patches.length ? (
                <FilePatch key={file.path} patches={file.patches}>
                  {line}
                </FilePatch>
              ) : (
                <div key={file.path}>{line}</div>
              )
            })}
          {open && !all && files.length > 5 && (
            <button onClick={() => setAll(true)}>{t('agent.moreChanges', { count: files.length - 5 })}</button>
          )}
        </section>
      )}
      {opened && (
        <section>
          <header>
            <strong>{t('agent.opened')}</strong>
            <HideButton
              label={t('agent.hideOpened')}
              hide={() => void patch({ nativeChatOpenedPullRequests: false })}
            />
          </header>
          {[...summary.opened.values()].map((p) => (
            <div key={p.url}>
              <Link href={p.url}>
                {p.provider === 'github' ? 'PR #' : 'MR !'}
                {p.number} · {pr?.url === p.url ? pr.title : p.url.replace(/^https?:\/\//i, '')}
              </Link>
            </div>
          ))}
        </section>
      )}
    </div>
  )
}
