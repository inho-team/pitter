import { fireEvent, render, screen } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import { Composer, useComposerDraft } from '../src/agent/Composer.js'
import { I18nProvider } from '../src/i18n/index.js'
import { useDraftCarry } from '../src/terminal/composer-draft-read.js'
import { fakeClient } from './fake-client.js'

test.each(['ctrlKey', 'metaKey'])('composer handles %s+Z once after a transfer, outside composition', (modifier) => {
  const { client } = fakeClient()
  const send = vi.fn()
  function TerminalInput() {
    const draft = useComposerDraft()
    const { carry, undoCarry } = useDraftCarry(draft)
    return (
      <>
        <button onClick={() => carry('terminal line')}>Transfer</button>
        <Composer
          agent="codex"
          agentName="Codex"
          working={false}
          terminalDraft={{ ...draft, undoCarry }}
          modelMenu={null}
          permissionMenu={null}
          onModelClick={vi.fn()}
          onPermissionClick={vi.fn()}
          onSend={send}
          onStop={vi.fn()}
          voice={{ speech: client.speech, hostId: 'h1' }}
        />
      </>
    )
  }
  render(
    <I18nProvider lang="en">
      <TerminalInput />
    </I18nProvider>,
  )
  const field = screen.getByRole<HTMLTextAreaElement>('textbox')
  fireEvent.change(field, { target: { value: 'original' } })
  fireEvent.click(screen.getByText('Transfer'))
  const undo = { key: 'z', [modifier]: true }
  fireEvent.keyDown(field, { ...undo, isComposing: true })
  expect(field.value).toBe('original\nterminal line')
  expect(fireEvent.keyDown(field, undo)).toBe(false)
  expect(field.value).toBe('original')
  expect(fireEvent.keyDown(field, undo)).toBe(true)
  expect(send).not.toHaveBeenCalled()
})
