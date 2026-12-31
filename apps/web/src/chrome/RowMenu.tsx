import { createContext, useContext, useState, type HTMLAttributes, type ReactNode } from 'react'
import { useI18n, type Translate } from '../i18n/index.js'
import { DotsIcon } from '../theme/icons.js'
import { useLongPress } from '../theme/long-press.js'
import { ContextMenu } from './ContextMenu.js'
import type { MenuItem } from './tab-menu.js'
import './row-menu.css'

type Menu = { x: number; y: number; keyboard: boolean; items: MenuItem[] }
export const RowMenus = createContext<((menu: Menu) => void) | null>(null)

/** Mobile web and standalone lists don't have the desktop menu host. */
export function MenuHost({ children }: { children: ReactNode }) {
  const parent = useContext(RowMenus)
  const [menu, setMenu] = useState<Menu>()
  const close = () => setMenu(undefined)
  if (parent) return children
  return (
    <RowMenus.Provider value={setMenu}>
      {children}
      {menu && <ContextMenu {...menu} onPicked={close} onDismiss={close} />}
    </RowMenus.Provider>
  )
}

export function RowMenu({
  name,
  items,
  children,
  ...row
}: HTMLAttributes<HTMLDivElement> & { name: string; items: MenuItem[] }) {
  const { t } = useI18n()
  const show = useContext(RowMenus)
  const open = (x: number, y: number, keyboard = false) => show?.({ x, y, items, keyboard })
  const hold = useLongPress((x, y) => open(x, y))
  const anchored = (el: HTMLElement, keyboard: boolean) => {
    const { left, bottom } = el.getBoundingClientRect()
    open(left, bottom, keyboard)
  }
  if (!items.length) return <div {...row}>{children}</div>
  return (
    <div
      {...row}
      data-row-menu=""
      {...hold}
      onKeyDown={(e) => {
        if (e.key !== 'ContextMenu' && !(e.key === 'F10' && e.shiftKey)) return
        e.preventDefault()
        e.stopPropagation()
        anchored(e.currentTarget, true)
      }}
    >
      {children}
      <button
        className="row-more"
        aria-haspopup="menu"
        aria-label={t('row.more', { name })}
        onClick={(e) => anchored(e.currentTarget, e.detail === 0)}
      >
        <DotsIcon size={17} />
        <span className="row-more-label">{t('mobile.more')}</span>
      </button>
    </div>
  )
}

export function teamItems(t: Translate, edit?: () => void, workflow?: () => void, remove?: () => void): MenuItem[] {
  const items: MenuItem[] = []
  if (edit) items.push({ label: t('team.editTeam'), run: edit }, { label: t('row.members'), run: edit })
  if (workflow) items.push({ label: t('team.workflow'), run: workflow })
  if (remove) items.push({ label: t('teamDlg.delete'), danger: true, line: true, run: remove })
  return items
}

export function botItems(
  t: Translate,
  actions: {
    edit(): void
    chat(): void
    remove?: (() => void) | undefined
    workflow?: (() => void) | undefined
    dm?: boolean
  },
): MenuItem[] {
  const { edit, chat, remove, workflow, dm } = actions
  const items: MenuItem[] = [{ label: t('team.memberSettings'), run: edit }]
  if (!dm) items.push({ label: t('row.teams'), run: edit })
  items.push({ label: t('row.chat'), run: chat })
  if (workflow) items.push({ label: t('team.memberWorkflow'), run: workflow })
  if (remove) items.push({ label: t('member.delete'), danger: true, line: true, run: remove })
  return items
}
