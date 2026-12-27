import { errorMessage } from '../api/api-failure.js'
import {
  ActionModel,
  ActionFields,
  type ActionMenu,
  type ProjectActionQuery,
  type ProjectActionState,
  type LaunchState,
} from '@pitter/protocol'
import { useState, useRef } from 'react'
import type { PitterClient } from '../api/client.js'
import { useI18n } from '../i18n/index.js'

export type Action = ProjectActionQuery['action']
export type ActionProps = {
  client: PitterClient['settings']
  host: string
  id: string
  busy: boolean
  setBusy: (v: boolean) => void
}
export function useProjectAction({ client, host, id, busy, setBusy }: ActionProps) {
  const { t } = useI18n()
  const [action, pick] = useState<Action>()
  const [state, loaded] = useState<ProjectActionState>()
  const [agents, list] = useState<LaunchState['agents']>([])
  const [fields, set] = useState<ActionFields>({})
  const [confirmed, confirm] = useState(false)
  const [show, reveal] = useState(false)
  const [error, fail] = useState('')
  const [saved, done] = useState(false)
  const area = useRef<HTMLTextAreaElement>(null)
  const [catalog, setCatalog] = useState<ActionMenu>()
  const [refreshing, refresh] = useState(false)
  const [unavailable, setUnavailable] = useState(false)
  const [model, selectModel] = useState<ActionModel>()
  function modelSelection() {
    const menu = catalog ?? state?.menus?.find((m) => m.agent === fields.agentId)
    const chosen = model ? model.id : menu?.current
    const row = menu?.models.find((m) => m.id === chosen)
    const effort = model?.effort === undefined ? row?.effort : model.effort
    const device = menu?.origin === 'probe'
    const missing = !!(device && chosen && !row)
    const invalidEffort = !!effort && !row?.levels.some((l) => l.id === effort)
    return { menu, chosen, row, effort, device, missing, invalidEffort }
  }
  const { menu, chosen, row, effort, device, missing, invalidEffort } = modelSelection()
  async function fetchModels() {
    if (!state || !action || !menu || busy) return
    setBusy(true)
    refresh(true)
    setUnavailable(false)
    confirm(false)
    done(false)
    try {
      const result = await client.actionCatalog(host, { id, action, agent: menu.agent, revision: state.revision })
      setCatalog(result)
    } catch {
      setUnavailable(true)
    } finally {
      setBusy(false)
      refresh(false)
    }
  }
  function updateModel(value: ActionModel) {
    selectModel(
      value.id === menu?.current && (value.effort === undefined || value.effort === row?.effort) ? undefined : value,
    )
    confirm(false)
    done(false)
  }
  const dirty =
    state &&
    (!!model ||
      (['agentId', 'commandInputTemplate', 'agentArgs', 'surface'] as const).some((k) => fields[k] !== state.fields[k]))
  const valid =
    !(model && (missing || invalidEffort)) &&
    ActionFields.safeParse(fields).success &&
    (!model || ActionModel.safeParse(model).success)
  function change(patch: ActionFields) {
    if ('agentId' in patch) {
      setCatalog(undefined)
      selectModel(undefined)
      setUnavailable(false)
    }
    set({ ...fields, ...patch })
    confirm(false)
    done(false)
  }
  async function choose(next: Action | undefined) {
    selectModel(undefined)
    setUnavailable(false)
    pick(next)
    loaded(undefined)
    set({})
    fail('')
    reveal(false)
    confirm(false)
    done(false)
    if (!next) return
    setBusy(true)
    try {
      const [s, catalog] = await Promise.all([
        client.projectAction(host, { id, action: next }),
        client.launch(host).catch(() => undefined),
      ])
      list(catalog?.agents.filter((a) => a.enabled && (!s.menus || s.menus.some((m) => m.agent === a.id))) ?? [])
      setCatalog(undefined)
      loaded(s)
      set(s.fields)
    } catch (e) {
      fail(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }
  async function save() {
    if (!state || !action || !dirty || !valid || busy || !confirmed) return
    setBusy(true)
    fail('')
    try {
      const result = await client.changeAction(host, {
        id,
        action,
        revision: state.revision,
        fields,
        confirmed,
        model,
        ...(device && model?.id ? { verifyCatalog: true as const } : {}),
      })
      selectModel(undefined)
      setCatalog(result.catalog)
      loaded(result)
      setUnavailable(false)
      set(result.fields)
      confirm(false)
      done(true)
      reveal(false)
    } catch (e) {
      fail(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }
  function insert(token: string) {
    const el = area.current
    if (!el) return
    const start = el.selectionStart
    change({ commandInputTemplate: el.value.slice(0, start) + token + el.value.slice(el.selectionEnd) })
    requestAnimationFrame(() => {
      el.focus()
      el.setSelectionRange(start + token.length, start + token.length)
    })
  }
  function restoreBuiltins() {
    setCatalog(undefined)
    confirm(false)
    setUnavailable(false)
  }
  function reset(state: ProjectActionState) {
    selectModel(undefined)
    setCatalog(undefined)
    set(state.fields)
    confirm(false)
    fail('')
    reveal(false)
  }
  return {
    t,
    action,
    state,
    dirty,
    choose,
    save,
    error,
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
    area,
    insert,
    show,
    reveal,
    confirmed,
    confirm,
    valid,
    saved,
    reset,
  }
}
