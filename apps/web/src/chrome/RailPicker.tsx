import { useEffect, useLayoutEffect, useRef, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { useI18n } from '../i18n/index.js'
import { CheckIcon } from '../theme/icons.js'
import { railTools, toolLooks, type RailTool } from './rail-tools.js'

/** The menu sits outside the rail in the page, so an auto-hiding rail asks before it closes. */
export const inRailPicker = (target: EventTarget | null) =>
  target instanceof Element && !!target.closest('.rail-picker')

type Props = {
  /** The button that opened the menu. */
  anchor: HTMLButtonElement
  enabled: RailTool[]
  onTool(tool: RailTool, on: boolean): void
  onClose(): void
}

/** Chooses the tools on the app rail. It stays open so that several can be picked at once. */
export function RailPicker({ anchor, enabled, onTool, onClose }: Props) {
  const { t } = useI18n()
  const box = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const menu = box.current!
    const place = () => {
      const at = anchor.getBoundingClientRect()
      menu.style.left = at.right + 8 + 'px'
      menu.style.top = Math.max(6, Math.min(at.top, innerHeight - menu.offsetHeight - 6)) + 'px'
    }
    place()
    menu.querySelector('button')?.focus({ preventScroll: true })
    window.addEventListener('resize', place)
    return () => window.removeEventListener('resize', place)
  }, [anchor])
  useEffect(() => {
    const outside = (e: PointerEvent) => {
      if (!inRailPicker(e.target) && !anchor.contains(e.target as Node)) onClose()
    }
    document.addEventListener('pointerdown', outside, true)
    return () => document.removeEventListener('pointerdown', outside, true)
  }, [anchor, onClose])
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape' || e.key === 'Tab') {
      e.preventDefault()
      e.stopPropagation()
      onClose()
      anchor.focus()
      return
    }
    const items = [...box.current!.querySelectorAll('button')]
    const now = items.indexOf(document.activeElement as HTMLButtonElement)
    const next = { ArrowDown: now + 1, ArrowUp: now - 1, Home: 0, End: -1 }[e.key]
    if (next === undefined) return
    e.preventDefault()
    items.at(next % items.length)?.focus()
  }
  return createPortal(
    <div ref={box} className="kr rail-picker" role="menu" aria-label={t('rail.addTools')} onKeyDown={onKeyDown}>
      <div className="lbl">{t('rail.addTools')}</div>
      {railTools.map((id) => {
        const { title, Icon } = toolLooks[id]
        const on = enabled.includes(id)
        return (
          <button key={id} type="button" role="menuitemcheckbox" aria-checked={on} onClick={() => onTool(id, !on)}>
            <Icon size={16} />
            <span>{t(title)}</span>
            {on && <CheckIcon size={16} />}
          </button>
        )
      })}
    </div>,
    document.body,
  )
}
