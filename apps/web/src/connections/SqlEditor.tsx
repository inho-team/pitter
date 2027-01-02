import { useId, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { useI18n } from '../i18n/index.js'
import type { DbCatalog } from './db-catalog.js'
import { completeSql, type SqlSuggestion } from './sql-completion.js'

type Props = {
  editor: RefObject<HTMLTextAreaElement | null>
  catalog: DbCatalog
  sql: string
  edit: (value: string) => void
  run: () => void
}

type Choices = ReturnType<typeof completeSql> & { active: number; caret: number }

export function SqlEditor({ editor, catalog, sql, edit, run }: Props) {
  const { t } = useI18n()
  const [choices, show] = useState<Choices>()
  const recent = useRef<string[]>([])
  const list = useId()
  const activeId = choices && list + '-' + choices.active
  useLayoutEffect(() => {
    if (activeId) document.getElementById(activeId)?.scrollIntoView?.({ block: 'nearest' })
  }, [activeId])

  function suggest(input: HTMLTextAreaElement) {
    const caret = input.selectionStart
    if (caret !== input.selectionEnd) return show(undefined)
    const options = completeSql(input.value, caret, catalog.snapshot(), recent.current)
    show(options.items.length ? { ...options, active: 0, caret } : undefined)
  }

  function accept(item: SqlSuggestion) {
    const input = editor.current
    if (!input || !choices) return
    const { start, end, caret } = choices
    show(undefined)
    if (input.selectionStart !== caret || input.selectionEnd !== caret) return
    if (input.value.length - (end - start) + item.insert.length > input.maxLength) return
    input.setRangeText(item.insert, start, end, 'end')
    edit(input.value)
    recent.current = [item.insert, ...recent.current.filter((entry) => entry !== item.insert)].slice(0, 20)
  }

  return (
    <>
      <textarea
        ref={editor}
        aria-label="SQL"
        aria-autocomplete="list"
        aria-controls={choices ? list : undefined}
        aria-activedescendant={activeId}
        value={sql}
        spellCheck={false}
        maxLength={65536}
        onBlur={() => show(undefined)}
        onSelect={(event) => {
          if (!choices) return
          const { selectionStart, selectionEnd } = event.currentTarget
          if (selectionStart !== choices.caret || selectionEnd !== choices.caret) show(undefined)
        }}
        onChange={(event) => {
          const input = event.currentTarget
          edit(input.value)
          if ((event.nativeEvent as InputEvent).isComposing) return show(undefined)
          if (choices || input.value[input.selectionStart - 1] === '.') suggest(input)
        }}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return
          if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
            event.preventDefault()
            show(undefined)
            run()
            return
          }
          if (event.ctrlKey && event.key === ' ') {
            event.preventDefault()
            suggest(event.currentTarget)
            return
          }
          if (!choices) return
          if (event.key === 'Escape') {
            event.preventDefault()
            event.stopPropagation()
            show(undefined)
          } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault()
            const count = choices.items.length
            const active = (choices.active + (event.key === 'ArrowDown' ? 1 : -1) + count) % count
            show({ ...choices, active })
          } else if (event.key === 'Enter' || (event.key === 'Tab' && !event.shiftKey)) {
            event.preventDefault()
            accept(choices.items[choices.active]!)
          }
        }}
      />
      {choices && (
        <div className="db-suggestions">
          <ul id={list} role="listbox" aria-label={t('db.suggestions')}>
            {choices.items.map((item, index) => (
              <li
                key={index}
                id={list + '-' + index}
                role="option"
                aria-selected={choices.active === index}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => accept(item)}
              >
                <code>{item.label}</code>
                {item.column && (
                  <small>
                    {item.column.type}
                    {item.column.primary && ' · PK'}
                    {item.foreign && ' · FK'}
                    {item.column.nullable && ' · NULL'}
                  </small>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  )
}
