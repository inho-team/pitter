import { startAgents } from '../terminal/start-agents.js'
import { EngineMark, engineOf } from '../agent/EngineMark.js'
import { usePitter, type PitterStore } from '../api/store.js'
import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react'
import type { NewTabMenuLayout } from '@pitter/protocol'
import { ArrowUpIcon, GripIcon } from '../theme/icons.js'
import { useI18n } from '../i18n/index.js'
import { usePitterSettings, useStartAgentSettings } from './SettingsProvider.js'
import { useAdvancedMode } from './WorkspaceMode.js'
import './menu-editor.css'

const titles = {
  terminal: 'menu.terminal',
  browser: 'menu.browser',
  'mobile-emulator': 'menu.simulator',
  screens: 'settings.screenMenu',
  scenes: 'menu.scenes',
  logs: 'menu.logs',
} as const
const main = Object.keys(titles) as (keyof typeof titles)[]
const floatingItems = ['terminal', 'browser', 'logs'] as const
export function menuOrder(layout: NewTabMenuLayout, floating = false) {
  const defaults = floating ? floatingItems : main
  const order = [...new Set(layout.order)]
  // New items go after their predecessor in the default order, and items saved in other environments are kept.
  defaults.forEach((id, i) => {
    if (!order.includes(id)) order.splice(i ? order.indexOf(defaults[i - 1]!) + 1 : 0, 0, id)
  })
  return order.filter((id): id is keyof typeof titles => defaults.some((key) => key === id))
}
export function visibleMenu(layout: NewTabMenuLayout, floating = false) {
  return menuOrder(layout, floating).filter((id) => id === 'terminal' || !layout.hidden.includes(id))
}
export function CreateRows({ rows }: { rows: Record<keyof typeof titles, ReactNode> }) {
  const { settings } = usePitterSettings()
  return visibleMenu(settings.newTabMenuLayout).map((id) => <Fragment key={id}>{rows[id]}</Fragment>)
}
export function MenuEditor({
  layout,
  save,
  floating = false,
}: {
  layout: NewTabMenuLayout
  save: (layout: NewTabMenuLayout) => void
  floating?: boolean
}) {
  const { t } = useI18n()
  const advanced = useAdvancedMode()
  if (!advanced) return null
  return (
    <LayoutEditor
      layout={layout}
      save={save}
      setting={floating ? 'floatingTerminalNewTabMenuLayout' : 'newTabMenuLayout'}
      rows={menuOrder(layout, floating).map((id) => ({ id, name: t(titles[id]), locked: id === 'terminal' }))}
    />
  )
}

type AgentEditorProps = { store: PitterStore; focus?: boolean }
export function StartAgentEditor(props: AgentEditorProps) {
  return useAdvancedMode() ? <AgentLayout {...props} /> : null
}
function AgentLayout({ store, focus = false }: AgentEditorProps) {
  const hosts = usePitter(store, (s) => s.hosts).filter((h) => h.state === 'connected')
  const available = usePitter(store, (s) => s.agentsAvailable)
  const sessions = usePitter(store, (s) => s.agents)
  const { settings, patch } = useStartAgentSettings()
  const layout = settings.startAgentLayout
  const { order, hidden, automatic } = startAgents(
    hosts.flatMap((h) => available[h.id] ?? []),
    layout,
    hosts.flatMap((h) => (sessions[h.id] ?? []).map((s) => s.agent)),
  )
  // Capture the automatic selection on first edit, including when the last hidden agent is enabled.
  return (
    <LayoutEditor
      setting="startAgentMenu"
      focus={focus}
      layout={automatic ? { order: order.slice(0, 128), hidden: hidden.slice(0, 128) } : layout}
      canReset={!automatic}
      save={(startAgentLayout) => void patch({ startAgentLayout })}
      rows={order.map((id) => ({ id, name: engineOf(id).name, icon: <EngineMark agent={id} size={18} /> }))}
    />
  )
}

function LayoutEditor({
  layout,
  save,
  setting: key,
  rows,
  canReset = !!(layout.order.length || layout.hidden.length),
  focus = false,
}: {
  layout: NewTabMenuLayout
  save: (layout: NewTabMenuLayout) => void
  setting: 'startAgentMenu' | 'newTabMenuLayout' | 'floatingTerminalNewTabMenuLayout'
  rows: { id: string; name: string; locked?: boolean; icon?: ReactNode }[]
  canReset?: boolean
  focus?: boolean
}) {
  const { t } = useI18n()
  const [drag, setDrag] = useState<string>()
  const ids = rows.map((row) => row.id)
  const ref = useRef<HTMLElement>(null)
  useEffect(() => {
    if (focus) ref.current?.scrollIntoView?.({ block: 'start' })
  }, [focus])
  function move(from: number, to: number) {
    if (from < 0 || from === to || to < 0 || to >= ids.length) return
    const next = [...ids]
    next.splice(to, 0, ...next.splice(from, 1))
    const order: string[] = [...next]
    for (const [i, id] of layout.order.entries()) {
      if (order.includes(id)) continue
      const previous = layout.order[i - 1]
      order.splice(previous ? order.indexOf(previous) + 1 : 0, 0, id)
    }
    save({ ...layout, order: order.slice(0, 128) })
  }
  return (
    <section ref={ref} className="menu-editor" data-setting={key} aria-label={t(`settings.${key}`)}>
      <div className="prefs-title">
        <h3 className="settings-caption">{t(`settings.${key}`)}</h3>
        <button type="button" disabled={!canReset} onClick={() => save({ order: [], hidden: [] })}>
          {t(key === 'startAgentMenu' ? 'settings.resetStartAgentMenu' : 'settings.resetMenu')}
        </button>
      </div>
      <p>{t(key === 'startAgentMenu' ? 'settings.startAgentHint' : 'settings.menuHint')}</p>
      <ol>
        {rows.map(({ id, name, icon, locked }, i) => {
          return (
            <li
              key={id}
              draggable
              onDragStart={(e) => {
                e.dataTransfer.setData('text/plain', id)
                setDrag(id)
              }}
              onDragEnd={() => setDrag(undefined)}
              onDragOver={(e) => {
                if (drag) e.preventDefault()
              }}
              onDrop={(e) => {
                if (!drag) return
                e.preventDefault()
                move(
                  ids.findIndex((x) => x === drag),
                  i,
                )
                setDrag(undefined)
              }}
            >
              <GripIcon size={15} />
              <label>
                <input
                  type="checkbox"
                  checked={locked || !layout.hidden.includes(id)}
                  disabled={locked}
                  onChange={(e) =>
                    save({
                      ...layout,
                      hidden: e.target.checked
                        ? layout.hidden.filter((x) => x !== id)
                        : [id, ...layout.hidden].slice(0, 128),
                    })
                  }
                />
                {icon}
                {name}
              </label>
              {([-1, 1] as const).map((delta) => (
                <button
                  key={delta}
                  type="button"
                  aria-label={t(delta < 0 ? 'settings.moveMenuUp' : 'settings.moveMenuDown', { name })}
                  disabled={i + delta < 0 || i + delta >= ids.length}
                  onClick={() => move(i, i + delta)}
                >
                  <ArrowUpIcon size={15} />
                </button>
              ))}
            </li>
          )
        })}
      </ol>
    </section>
  )
}
