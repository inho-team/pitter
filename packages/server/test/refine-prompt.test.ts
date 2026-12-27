import { Hono } from 'hono'
import { expect, test, vi } from 'vitest'
import { refinePrompt } from '../src/channels/refine-prompt.js'
import { refinementModel } from '@pitter/protocol'

test('one bounded, text-only draft with no permission or session inputs', async () => {
  const chat = vi.fn(async () => '  editable draft  ')
  const local = { id: 'pc', isLocal: true, state: 'connected' }
  const model = vi.fn(() => {
    const pick = refinementModel([local], () => ['codex'])
    return pick && { engine: pick.engine, model: pick.model }
  })
  const app = new Hono().post('/', refinePrompt(model, chat))
  const post = (body: unknown) => app.request('/', { method: 'POST', body: JSON.stringify(body) })
  const input = { text: 'Fix this', language: 'ko' }
  expect((await post({ ...input, approved: true })).status).toBe(400)
  expect((await post({ ...input, text: 'a'.repeat(16001) })).status).toBe(400)
  expect(chat).not.toHaveBeenCalled()
  expect(await (await post(input)).json()).toBe('editable draft')
  expect(chat).toHaveBeenCalledExactlyOnceWith(
    { engine: 'codex', model: 'gpt-5.4-mini' },
    'low',
    expect.stringMatching(/Korean.*Goal.*Scope.*Task type.*Verification.*User decisions.*Fix this/s),
    expect.any(AbortSignal),
  )
  chat.mockRejectedValueOnce(new Error('private error'))
  expect(await (await post(input)).json()).toBeNull()
  model.mockReturnValueOnce(undefined)
  expect(await (await post(input)).json()).toBeNull()
  expect(chat).toHaveBeenCalledTimes(2)
  expect(refinementModel([{ ...local, isLocal: false }], () => ['codex'])).toBeUndefined()
})
