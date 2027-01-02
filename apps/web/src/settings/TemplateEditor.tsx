import {
  DraftName,
  DraftScope,
  StarterDraft,
  resolveDraft,
  starter,
  type DraftLayers,
  type ProjectPreferences,
} from '@pitter/protocol'
import { useRef, useState } from 'react'
import type { PitterClient } from '../api/client.js'
import { useI18n } from '../i18n/index.js'
import { Select } from '../theme/pick.js'

function Markdown({ value, update }: { value: string; update: (s: string) => void }) {
  const { t } = useI18n()
  const ref = useRef<HTMLTextAreaElement>(null)
  function change(action: 'up' | 'down' | 'add' | 'remove') {
    const area = ref.current!
    const lines = value.split('\n')
    const i = value.slice(0, area.selectionStart).split('\n').length - 1
    let next = i
    if (action === 'add') lines.splice(++next, 0, '- ')
    else if (action === 'remove') lines.splice(i, 1)
    else {
      next = i + (action === 'up' ? -1 : 1)
      if (next < 0 || next >= lines.length) return
      lines.splice(next, 0, ...lines.splice(i, 1))
    }
    const body = lines.join('\n')
    if (body.length > 16000) return
    update(body)
    const offset = lines.slice(0, next).reduce((n, line) => n + line.length + 1, 0)
    requestAnimationFrame(() => {
      area.focus()
      area.setSelectionRange(offset, offset)
    })
  }
  return (
    <>
      <textarea
        ref={ref}
        aria-label={t('draft.name')}
        rows={10}
        style={{ width: '100%', resize: 'vertical' }}
        maxLength={16000}
        value={value}
        onChange={(e) => update(e.target.value)}
      />
      <div className="cleanup-actions">
        {(['up', 'down', 'add', 'remove'] as const).map((action) => (
          <button key={action} type="button" onClick={() => change(action)}>
            {t(`draft.${action}`)}
          </button>
        ))}
      </div>
    </>
  )
}

export function TemplateEditor({
  host,
  project,
  client,
}: {
  host: string
  project: Pick<ProjectPreferences, 'id' | 'groupName'>
  client: PitterClient['settings']
}) {
  const { t } = useI18n()
  const [layers, set] = useState<DraftLayers>()
  const [name, select] = useState<DraftName>('task_request')
  const [scope, choose] = useState<DraftScope>('project')
  const [text, edit] = useState<StarterDraft>()
  const [status, mark] = useState<'busy' | 'saved' | 'error'>()
  const target = { host, project: project.id }
  const { source, draft } = resolveDraft(layers ?? {}, name, scope)
  const value = text ?? draft
  const busy = status === 'busy'
  function update(next?: StarterDraft) {
    edit(next)
    mark(undefined)
  }
  function customize(next: StarterDraft) {
    const preset = starter(name, value.language, value.style)
    update(value.body === preset.body ? starter(name, next.language, next.style) : next)
  }
  async function sync(save?: StarterDraft | null) {
    mark('busy')
    try {
      const result =
        save === undefined
          ? await client.templates(target)
          : await client.saveTemplate({
              target,
              name,
              scope,
              draft: save,
              approved: true,
              previous: layers?.[scope]?.[name] ?? null,
            })
      set(result)
      edit(undefined)
      mark(save === undefined ? undefined : 'saved')
    } catch {
      mark('error')
    }
  }
  return (
    <div className="quick-editor">
      <fieldset disabled={busy}>
        <legend>{t('draft.title')}</legend>
        {(!layers || status === 'error') && (
          <button type="button" className="ui-btn small" style={{ justifySelf: 'start' }} onClick={() => void sync()}>
            {t(layers ? 'settings.reloadAction' : 'draft.load')}
          </button>
        )}
        {status === 'error' && <small role="alert">{t('draft.error')}</small>}
        {layers && (
          <>
            <small>{t('draft.hint')}</small>
            <Select
              compact
              aria-label={t('draft.name')}
              value={name}
              options={DraftName.options.map((n) => ({ value: n, label: t(`draft.${n}`) }))}
              onChange={(v) => {
                select(DraftName.parse(v))
                update()
              }}
            />
            <Select
              compact
              aria-label={t('draft.scope')}
              value={scope}
              options={DraftScope.options.map((s) => ({
                value: s,
                label: t(`draft.${s}`),
                sub: s === 'workspace' ? (project.groupName ?? t('draft.ungrouped')) : undefined,
              }))}
              onChange={(v) => {
                choose(DraftScope.parse(v))
                update()
              }}
            />
            <small>{t('draft.source', { source: t(`draft.${source}`) })}</small>
            <div className="cleanup-actions">
              <Select
                compact
                aria-label={t('draft.language')}
                value={value.language}
                options={[
                  { value: 'en', label: t('draft.english') },
                  { value: 'ko', label: t('draft.korean') },
                ]}
                onChange={(v) => customize({ ...value, language: StarterDraft.shape.language.parse(v) })}
              />
              <Select
                compact
                aria-label={t('draft.style')}
                value={value.style}
                options={StarterDraft.shape.style.options.map((s) => ({ value: s, label: t(`draft.${s}`) }))}
                onChange={(v) => customize({ ...value, style: StarterDraft.shape.style.parse(v) })}
              />
              <button type="button" onClick={() => update(starter(name, value.language, value.style))}>
                {t('draft.preset')}
              </button>
            </div>
            <Markdown value={value.body} update={(body) => update({ ...value, body })} />
            <div className="cleanup-actions">
              <button type="button" onClick={() => void sync(value)}>
                {t('file.save')}
              </button>
              <button type="button" disabled={!layers[scope]?.[name]} onClick={() => void sync(null)}>
                {t('draft.reset')}
              </button>
              {status === 'saved' && <small role="status">{t('draft.saved')}</small>}
            </div>
          </>
        )}
      </fieldset>
    </div>
  )
}
