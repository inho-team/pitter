import { fireEvent, render, screen } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import { DagStarter } from '../src/chrome/RoomWorkflows.js'
import type { Rooms } from '../src/chrome/rooms.js'
import { I18nProvider } from '../src/i18n/index.js'
import { createRef } from 'react'

test.each(['초안', '/DAG 초안'])('워크플로 시작 버튼은 초안을 유지하고 입력창에 포커스를 돌려준다 (%s)', (draft) => {
  const write = vi.fn()
  const input = createRef<HTMLTextAreaElement>()
  render(
    <I18nProvider lang="ko">
      <DagStarter room={{ draft, write } as unknown as Rooms} input={input} />
      <textarea ref={input} />
    </I18nProvider>,
  )
  const button = screen.getByRole('button', { name: '워크플로 시작' })
  expect(button.getAttribute('type')).toBe('button')
  expect(button.querySelector('svg')).toBeTruthy()
  fireEvent.click(button)
  expect(write).toHaveBeenCalledWith('/dag 초안')
  expect(document.activeElement).toBe(input.current)
})
