import { Columns2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { usePitter, type PitterStore, type WorktreeRef } from '../api/store.js'
import { useI18n } from '../i18n/index.js'
import { engineOf } from './EngineMark.js'

type Props = WorktreeRef & { store: PitterStore; text: string; disabled: boolean }
type Pick = { agent: string; model: string; label: string }

export function CompareModels(props: Props) {
  const { t } = useI18n()
  const agents = usePitter(props.store, (s) => s.agentsAvailable[props.hostId]?.join(',') ?? '')
  const [open, setOpen] = useState(false)
  return (
    <>
      <button
        type="button"
        className="ui-btn"
        aria-label={t('compareModels.title')}
        title={t('compareModels.title')}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <Columns2 className="draft-icon" size={17} aria-hidden="true" />
        <span>{t('compareModels.title')}</span>
      </button>
      {open && (
        <Picker
          key={JSON.stringify([agents, props.hostId, props.worktreeId])}
          agents={agents}
          {...props}
          close={() => setOpen(false)}
        />
      )}
    </>
  )
}

function Picker({
  agents,
  store,
  hostId,
  worktreeId,
  text,
  disabled,
  close,
}: Props & { agents: string; close(): void }) {
  const { t } = useI18n()
  const [options, setOptions] = useState<Pick[]>()
  const [selected, setSelected] = useState<Pick[]>([])
  useEffect(() => {
    let live = true
    void Promise.all(
      agents
        .split(',')
        .filter(Boolean)
        .map(async (agent) => {
          const models = await store.comparisonModels({ hostId, worktreeId }, agent).catch(() => [])
          return models.map((m) => ({ agent, model: m.id, label: m.label }))
        }),
    ).then((groups) => {
      if (live) setOptions(groups.flat())
    })
    return () => {
      live = false
    }
  }, [agents, hostId, worktreeId, store])
  const count = selected.length
  return (
    <div style={{ maxHeight: '32vh', overflowY: 'auto', padding: 6, overflowWrap: 'anywhere' }}>
      <div>{t('compareModels.hint')}</div>
      {!options
        ? t('agent.modelsLoading')
        : options.length < 2
          ? t('agent.modelsNone')
          : options.map((pick) => {
              const checked = selected.includes(pick)
              return (
                <label key={JSON.stringify([pick.agent, pick.model])} style={{ display: 'block', paddingBlock: 4 }}>
                  <input
                    type="checkbox"
                    checked={checked}
                    disabled={!checked && count >= 3}
                    onChange={() => setSelected(checked ? selected.filter((p) => p !== pick) : [...selected, pick])}
                  />
                  {engineOf(pick.agent).name} · {pick.label}
                </label>
              )
            })}
      {count >= 2 && <div role="status">{t('compareModels.cost', { count })}</div>}
      <button
        type="button"
        className="ui-btn"
        disabled={disabled || count < 2}
        onClick={() => {
          if (store.compareModels({ hostId, worktreeId }, selected, text)) close()
          else store.notify(t('compareModels.unavailable'))
        }}
      >
        {t('compareModels.send')}
      </button>
    </div>
  )
}
