import { expect, it, vi } from 'vitest'
import { ActionError } from '../src/index.js'
import { ax, capture, evaluate, fakeClock, mouse, pending, save, setup } from './action-page.js'

fakeClock()
const code = 'document.title'
const action = { do: 'evaluate', code } as const
const tick = (ms: number) => vi.advanceTimersByTimeAsync(ms)
const answer = 'Page.handleJavaScriptDialog'
const opening = 'Page.javascriptDialogOpening'
const alert = { type: 'alert', message: 'Review' }
const saveClick = { do: 'click', target: save } as const

it.each([false, 0, '', undefined, { count: 5 }])(
  'preserves evaluation result %j and only defaults absent values to null',
  async (value) => {
    const p = await setup({ [evaluate]: () => ({ result: { value } }) })
    expect(await p.run(action)).toEqual({ receipt: { value: value ?? null } })
    expect(p.calls(evaluate).at(-1)).toEqual({
      expression: code,
      throwOnSideEffect: true,
      returnByValue: true,
      timeout: 5000,
    })
  },
)

it('counts JSON quotes toward the limit and rejects the first character over it', async () => {
  let value = 'x'.repeat(199998)
  const p = await setup({ [evaluate]: () => ({ result: { value } }) })
  expect((await p.run(action)).receipt.value).toBe(value)
  value += 'x'
  await expect(p.run(action)).rejects.toMatchObject({
    code: 'script_error',
    message: expect.stringContaining('too large (up to 200000'),
  })
})

it('prefers exception descriptions, truncates details, and gives a separate suggestion for side effects', async () => {
  const exceptionDetails: { exception?: { description: string }; text: string } = {
    text: 'SyntaxError',
    exception: { description: 'x'.repeat(500) + 'omitted' },
  }
  const p = await setup({ [evaluate]: () => ({ exceptionDetails }) })
  await expect(p.run(action)).rejects.toMatchObject({
    code: 'script_error',
    message: 'evaluate failed: ' + 'x'.repeat(500),
  })
  delete exceptionDetails.exception
  await expect(p.run(action)).rejects.toMatchObject({ code: 'script_error', message: 'evaluate failed: SyntaxError' })
  exceptionDetails.text = 'EvalError: Possible side-effect in debug-evaluate'
  await expect(p.run(action)).rejects.toMatchObject({
    code: 'script_error',
    message: expect.stringContaining('click and fill'),
  })
})

it('sends a five-second runtime budget but bounds a silent transport at the ten-second action deadline', async () => {
  const p = await setup({
    [evaluate]: ({ expression }: { expression: string }) => (expression === code ? pending() : { result: {} }),
  })
  const failed = vi.fn()
  const run = p.run(action).catch(failed)
  await tick(5000)
  expect(p.calls(evaluate).at(-1)).toHaveProperty('timeout', 5000)
  await tick(4999)
  expect(failed).not.toHaveBeenCalled()
  await tick(1)
  await run
  expect(failed).toHaveBeenCalledWith(expect.objectContaining({ code: 'timeout' }))
  expect(vi.getTimerCount()).toBe(0)
})

it.each(['user_in_control', 'waiting_approval'] as const)(
  'preserves %s through active, queued and later calls on the same signal',
  async (reason) => {
    const stop = new AbortController()
    const error = new ActionError(reason, 'Wait until control is returned.')
    const work = Promise.withResolvers<{ data: string }>()
    const p = await setup({ [capture]: () => work.promise })
    const first = p.run({ do: 'screenshot' }, stop.signal)
    const queued = p.run(saveClick, stop.signal)
    await tick(0)
    expect(p.calls(capture)).toHaveLength(1)
    const before = p.sent.length
    stop.abort(error)
    await expect(first).rejects.toBe(error)
    await expect(queued).rejects.toBe(error)
    await expect(p.run(action, stop.signal)).rejects.toMatchObject({ code: reason, message: error.message })
    work.resolve({ data: 'late' })
    await tick(10000)
    expect(p.sent).toHaveLength(before)
    expect(vi.getTimerCount()).toBe(0)
    await expect(p.run(action)).resolves.toMatchObject({ receipt: { value: 1 } })
  },
)

it('turns a plain cancellation into run_ended and skips the next queued action', async () => {
  const stop = new AbortController()
  const p = await setup({ [ax]: pending })
  const waiting = p.run({ do: 'waitForText', text: 'Finish' }, stop.signal)
  const next = p.run({ do: 'reload' }, stop.signal)
  await tick(0)
  expect(p.calls(ax)).toHaveLength(1)
  stop.abort(new Error('stop'))
  for (const run of [waiting, next])
    await expect(run).rejects.toMatchObject({
      code: 'run_ended',
      message: expect.stringContaining('remaining actions were not done'),
    })
  expect(p.calls('Page.reload')).toEqual([])
})

it('interrupts a pending operation on disposal and removes its deadline', async () => {
  const p = await setup({ [capture]: pending })
  const screenshot = p.run({ do: 'screenshot' })
  await tick(0)
  expect(p.calls(capture)).toHaveLength(1)
  p.driver.dispose()
  await expect(screenshot).rejects.toMatchObject({ code: 'page_closed', message: 'The page was closed.' })
  expect(vi.getTimerCount()).toBe(0)
})

it.each(['No node with given id', 'Frame detached', 'Execution context was destroyed'])(
  'maps a missing CDP resource to stale_ref (%s)',
  async (message) => {
    const p = await setup({
      [capture]: () => {
        throw new Error(message)
      },
    })
    await expect(p.run({ do: 'screenshot' })).rejects.toMatchObject({
      code: 'stale_ref',
      message: expect.stringContaining('snapshot'),
    })
    expect(p.calls(capture)).toHaveLength(1)
  },
)

it.each([{ do: 'waitForText', text: 'missing' }, action, { do: 'snapshot' }, { do: 'screenshot' }] as const)(
  'interrupts $do and blocks further reads until the dialog is answered',
  async (read) => {
    const p = await setup({
      [ax]: pending,
      [capture]: pending,
      [evaluate]: ({ expression }: { expression: string }) => (expression === code ? pending() : { result: {} }),
    })
    const run = p.run(read)
    await tick(0)
    p.emit(opening, alert)
    await expect(run).rejects.toMatchObject({
      code: 'dialog_open',
      message: 'alert dialog opened: "Review". Answer it first.',
    })
    const count = p.sent.length
    await expect(p.run(action)).rejects.toMatchObject({
      code: 'dialog_open',
      message: expect.stringContaining('acceptDialog()'),
    })
    expect(p.sent).toHaveLength(count)
    p.emit('Page.javascriptDialogClosed', {})
    expect(p.driver.waitingDialog).toBeUndefined()
  },
)

it('includes a click-triggered prompt on the receipt and sends the answer to its originating session once', async () => {
  const p = await setup()
  const send = vi.spyOn(p.cdp, 'send')
  const click = p.run(saveClick)
  await tick(35)
  expect(p.calls(mouse).at(-1)).toHaveProperty('type', 'mouseReleased')
  const prompt = { type: 'prompt', message: 'x'.repeat(501) }
  p.emit(opening, prompt, 'child')
  expect((await click).receipt.dialog).toEqual({ type: 'prompt', message: 'x'.repeat(500) })
  const accept = p.run({ do: 'dialog', accept: true, text: 'yes' })
  await tick(0)
  expect(send).toHaveBeenCalledWith(answer, { accept: true, promptText: 'yes' }, 'child')
  p.emit(opening, alert)
  expect(await accept).toEqual({ receipt: { dialog: alert } })
  const dismiss = p.run({ do: 'dialog', accept: false })
  await tick(60)
  expect(await dismiss).toEqual({ receipt: {} })
  await expect(p.run({ do: 'dialog', accept: true })).rejects.toMatchObject({
    code: 'not_found',
    message: 'No dialog is open.',
  })
  expect(p.calls(answer)).toEqual([{ accept: true, promptText: 'yes' }, { accept: false }])
})

it('does not answer a replacement dialog with a late decision about the previous one', async () => {
  const decision = Promise.withResolvers<boolean>()
  const onDialog = vi.fn().mockReturnValueOnce(decision.promise).mockResolvedValueOnce(undefined)
  const p = await setup({}, { who: 'user', onDialog })
  p.emit(opening, alert)
  p.emit('Page.javascriptDialogClosed', {})
  p.emit(opening, { type: 'confirm', message: 'second' })
  decision.resolve(true)
  await tick(0)
  expect(p.calls(answer)).toEqual([])
  expect(p.driver.waitingDialog).toMatchObject({ message: 'second' })
})

it.each([9999, 10000, 10001])('caps a full screenshot of height %i and warns only when clipped', async (height) => {
  const p = await setup({
    'Page.getLayoutMetrics': () => ({ cssContentSize: { height, width: 782 } }),
    [capture]: () => ({ data: 'png' }),
  })
  const { receipt } = await p.run({ do: 'screenshot', full: true })
  expect(receipt.value).toBe('png')
  expect(receipt.notes).toEqual(height > 10000 ? ['Only the top 10000px was captured.'] : undefined)
  expect(p.calls(capture)).toEqual([
    {
      format: 'png',
      captureBeyondViewport: true,
      clip: { x: 0, y: 0, width: 782, height: Math.min(height, 10000), scale: 1 },
    },
  ])
})
