import { Select } from '../theme/pick.js'
import {
  ActionFields,
  ActionModel,
  isLaunchAction,
  projectActions,
  type ActionMenu,
  type ProjectActionState,
} from '@pitter/protocol'
import { useProjectAction, type Action, type ActionProps } from './use-project-action.js'
const variables: Partial<Record<Action, string[]>> = {
  commitMessage: ['branch', 'stagedFiles', 'stagedPatch', 'linkedIssue'],
  pullRequest: [
    'branch',
    'baseBranch',
    'currentTitle',
    'currentBody',
    'commitSummary',
    'changedFiles',
    'patch',
    'linkedIssue',
  ],
  branchName: ['firstPrompt', 'assistantMessage'],
}

export function ProjectActions(props: ActionProps) {
  const editor = useProjectAction(props)
  const { t, action, state, dirty, choose, save, error } = editor
  const { busy } = props
  return (
    <form
      className="quick-editor"
      data-setting="gitAction"
      onSubmit={(e) => {
        e.preventDefault()
        void save()
      }}
    >
      <fieldset disabled={busy}>
        <label>
          <span>{t('settings.gitAction')}</span>
          <Select
            compact
            aria-label={t('settings.gitAction')}
            disabled={!!dirty}
            value={action ?? ''}
            onChange={(v) => void choose(projectActions.find((a) => a === v))}
            options={[
              { value: '', label: t('settings.pickAction') },
              ...projectActions.map((a) => ({ value: a, label: t(`settings.${a}`) })),
            ]}
          />
          <small>{t('settings.actionHelp')}</small>
        </label>
        {action && state && (
          <>
            <ActionAgent editor={editor} state={state} />
            {state.boundAgent && <small>{t('settings.boundAction')}</small>}
            <ActionCommand editor={editor} action={action} state={state} />
            <ActionSave editor={editor} state={state} />
          </>
        )}
        {error && (
          <div role="alert">
            {error}
            <div className="cleanup-actions">
              <button type="button" onClick={() => void choose(action)}>
                {t('settings.reloadAction')}
              </button>
            </div>
          </div>
        )}
      </fieldset>
    </form>
  )
}

type EditorProps = { editor: ReturnType<typeof useProjectAction>; state: ProjectActionState }

function ActionAgent({ editor, state }: EditorProps) {
  const {
    t,
    fields,
    change,
    agents,
    menu,
    chosen,
    row,
    effort,
    device,
    missing,
    invalidEffort,
    model,
    fetchModels,
    refreshing,
    unavailable,
    restoreBuiltins,
    updateModel,
  } = editor
  const agentField = (state: ProjectActionState) => (
    <>
      <label>
        <span>{t('settings.agentPicker')}</span>
        <Select
          compact
          aria-label={t('settings.agentPicker')}
          disabled={state.boundAgent}
          value={fields.agentId === null ? 'auto' : (fields.agentId ?? '')}
          onChange={(v) => change({ agentId: v === 'auto' ? null : v || undefined })}
          options={[
            { value: '', label: t('settings.globalAction') },
            { value: 'auto', label: t('settings.autoAction') },
            ...(fields.agentId && !agents.some((a) => a.id === fields.agentId)
              ? [{ value: fields.agentId, label: fields.agentId, disabled: true }]
              : []),
            ...agents.map((a) => ({ value: a.id, label: a.name })),
          ]}
        />
      </label>
    </>
  )
  const modelStatus = (menu: ActionMenu) => (
    <>
      <div className="cleanup-actions">
        <button type="button" onClick={() => void fetchModels()}>
          {t('settings.refreshModels')}
        </button>
        <small aria-live="polite">
          {t(
            refreshing
              ? 'hostPrefs.loading'
              : unavailable
                ? 'settings.modelUnavailable'
                : device
                  ? 'settings.deviceModels'
                  : menu.origin === 'spec'
                    ? 'settings.gitModelsFallback'
                    : 'settings.builtinModels',
          )}
        </small>
        {device && (
          <button type="button" onClick={restoreBuiltins}>
            {t('settings.gitUseBuiltins')}
          </button>
        )}
      </div>
      {missing && <small role="alert">{t('settings.gitMissingModel')}</small>}
      {invalidEffort && (
        <div role="alert">
          {t('settings.gitMissingEffort')}
          <button type="button" onClick={() => updateModel({ id: chosen ?? null })}>
            {t('settings.undoAction')}
          </button>
        </div>
      )}
    </>
  )
  const modelFields = () => (
    <>
      {menu && (
        <>
          <label>
            <span>{t('settings.gitModel')}</span>
            <Select
              compact
              aria-label={t('settings.gitModel')}
              value={chosen === null ? '' : (row?.id ?? (missing ? '__missing' : '__custom'))}
              onChange={(v) => updateModel({ id: v === '__custom' ? '' : v || null })}
              options={[
                { value: '', label: t('settings.globalAction') },
                ...menu.models.map((m) => ({
                  value: m.id,
                  label: `${m.label}${m.preferred ? ` · ${t('settings.default')}` : ''}`,
                })),
                ...(missing ? [{ value: '__missing', label: String(chosen), disabled: true }] : []),
                ...(menu.dynamic && !device ? [{ value: '__custom', label: t('settings.gitModelInput') }] : []),
              ]}
            />
            <small>{t('settings.gitModelHint')}</small>
          </label>
          {menu.dynamic && <div>{modelStatus(menu)}</div>}
          {menu.dynamic && !device && chosen !== null && !row && (
            <label>
              <span>{t('settings.gitModelInput')}</span>
              <input
                value={chosen ?? ''}
                maxLength={128}
                onChange={(e) => updateModel({ id: e.target.value })}
                spellCheck={false}
              />
            </label>
          )}
          {row && row.levels.length > 0 && (
            <label>
              <span>{t('settings.agentEffort')}</span>
              <Select
                compact
                aria-label={t('settings.agentEffort')}
                value={effort ?? ''}
                onChange={(v) => updateModel({ id: row.id, effort: v || null })}
                options={[
                  { value: '', label: t('settings.globalAction') },
                  ...row.levels.map((l) => ({ value: l.id, label: l.label })),
                ]}
              />
            </label>
          )}
          {model && !ActionModel.safeParse(model).success && <div role="alert">{t('settings.invalidGitModel')}</div>}
        </>
      )}
    </>
  )
  return (
    <>
      {agentField(state)}
      {modelFields()}
    </>
  )
}

function ActionCommand({ editor, state, action }: EditorProps & { action: Action }) {
  const { t, fields, change, area, insert, show, reveal } = editor
  const commandFields = (action: Action, state: ProjectActionState) => (
    <>
      {isLaunchAction(action) && (
        <label>
          <span>{t('settings.actionSurface')}</span>
          <Select
            compact
            aria-label={t('settings.actionSurface')}
            value={fields.surface ?? ''}
            onChange={(to) => {
              const v = to
              change({ surface: v === 'chat' || v === 'terminal' ? v : undefined })
            }}
            options={[
              { value: '', label: t('projectValue.default') },
              { value: 'chat', label: t('settings.chat') },
              { value: 'terminal', label: t('settings.terminal') },
            ]}
          />
        </label>
      )}
      <label className="quick-check">
        <input
          type="checkbox"
          checked={fields.commandInputTemplate !== undefined}
          onChange={(e) =>
            change({
              commandInputTemplate: e.target.checked
                ? (state.fields.commandInputTemplate ?? '{basePrompt}')
                : undefined,
            })
          }
        />
        {t('settings.useActionTemplate')}
      </label>
      {fields.commandInputTemplate !== undefined && (
        <div>
          <label>
            <span>{t('settings.actionTemplate')}</span>
            <textarea
              ref={area}
              rows={4}
              maxLength={65536}
              value={fields.commandInputTemplate}
              onChange={(e) => change({ commandInputTemplate: e.target.value })}
              spellCheck={false}
            />
            <small>{t('settings.variableHint')}</small>
          </label>
          <div className="cleanup-actions">
            {['basePrompt', ...(variables[action] ?? [])].map((name) => (
              <button type="button" key={name} onClick={() => insert('{' + name + '}')}>
                {'{' + name + '}'}
              </button>
            ))}
          </div>
        </div>
      )}
    </>
  )
  const argumentFields = (state: ProjectActionState) => (
    <>
      <label>
        <span>{t('settings.actionArguments')}</span>
        <Select
          compact
          aria-label={t('settings.actionArguments')}
          disabled={state.boundArgs}
          value={fields.agentArgs === undefined ? 'inherit' : fields.agentArgs === null ? 'none' : 'custom'}
          onChange={(v) =>
            change({
              agentArgs: v === 'inherit' ? undefined : v === 'none' ? null : (state.fields.agentArgs ?? ''),
            })
          }
          options={[
            { value: 'inherit', label: t('settings.globalAction') },
            { value: 'none', label: t('settings.noArguments') },
            { value: 'custom', label: t('settings.customArguments') },
          ]}
        />
      </label>
      {typeof fields.agentArgs === 'string' && (
        <>
          {show && (
            <textarea
              aria-label={t('settings.customArguments')}
              rows={2}
              value={fields.agentArgs}
              readOnly={state.boundArgs}
              maxLength={8192}
              spellCheck={false}
              onChange={(e) => change({ agentArgs: e.target.value })}
            />
          )}
          <label className="quick-check">
            <input type="checkbox" checked={show} onChange={(e) => reveal(e.target.checked)} />
            {t('settings.showArguments')}
          </label>
        </>
      )}
    </>
  )
  return (
    <>
      {commandFields(action, state)}
      {argumentFields(state)}
    </>
  )
}

function ActionSave({ editor, state }: EditorProps) {
  const { t, fields, dirty, confirmed, confirm, valid, saved, reset } = editor
  return (
    <>
      {!ActionFields.safeParse(fields).success && <div role="alert">{t('settings.invalidAction')}</div>}
      {dirty && (
        <label className="quick-check">
          <input type="checkbox" checked={confirmed} onChange={(e) => confirm(e.target.checked)} />
          {t('settings.confirmAction')}
        </label>
      )}
      <div className="cleanup-actions">
        <button disabled={!dirty || !valid || !confirmed} type="submit">
          {t('settings.saveAction')}
        </button>
        {dirty && (
          <button type="button" onClick={() => reset(state)}>
            {t('settings.undoAction')}
          </button>
        )}
        {saved && <span role="status">{t('settings.savedAction')}</span>}
      </div>
    </>
  )
}
