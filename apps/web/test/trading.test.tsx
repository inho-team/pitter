// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { createMockPaperTrades } from '../src/api/mock-paper-trades.js'
import { TradingPane } from '../src/trading/TradingPane.js'

afterEach(cleanup)
const type = (name: string, value: string) =>
  fireEvent.input(screen.getByRole('textbox', { name }), { target: { value } })
const fill = () => {
  type('Symbol', 'demo')
  type('Quantity', '1000')
  type('Price', '12.30')
}

test('a simulated order shows its exact total and then appears in the history', async () => {
  render(<TradingPane client={createMockPaperTrades()} active />)
  expect(await screen.findByText(/No simulated orders yet/)).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Simulate purchase' }))
  expect(screen.getByRole('alert').textContent).toContain('a quantity up to 999,999')
  fill()
  expect(screen.getByRole('status', { name: 'Total' }).textContent).toContain('12,300')
  fireEvent.click(screen.getByRole('button', { name: 'Simulate purchase' }))
  const history = within(await screen.findByRole('table', { name: 'Order history' }))
  const row = history.getByRole('cell', { name: 'DEMO' }).closest('tr')!
  expect(row.textContent).toContain('Buy')
  expect(row.textContent).toContain('12,300')
})

test('retrying after a lost reply sends the same order id', async () => {
  const client = createMockPaperTrades()
  const add = vi.spyOn(client, 'add').mockRejectedValueOnce(new Error('offline'))
  render(<TradingPane client={client} active />)
  fill()
  fireEvent.click(screen.getByRole('button', { name: 'Simulate purchase' }))
  expect((await screen.findByRole('alert')).textContent).toContain('Could not save the order')
  fireEvent.click(screen.getByRole('button', { name: 'Simulate purchase' }))
  await screen.findByRole('table', { name: 'Order history' })
  expect(add.mock.calls[1]![0].id).toBe(add.mock.calls[0]![0].id)
})

test('selling is limited to the quantity held and keeps the average price', async () => {
  const client = createMockPaperTrades()
  await client.add({ id: crypto.randomUUID(), side: 'buy', symbol: 'DEMO', quantity: 1, price: '10' })
  await client.add({ id: crypto.randomUUID(), side: 'buy', symbol: 'DEMO', quantity: 2, price: '20' })
  const add = vi.spyOn(client, 'add')
  render(<TradingPane client={client} active />)
  const holdings = () => screen.getByRole('table', { name: 'Holdings' }).textContent
  await screen.findByRole('table', { name: 'Holdings' })
  expect(holdings()).toContain('DEMO316.6750')
  fireEvent.click(screen.getByRole('button', { name: 'Sell' }))
  type('Symbol', 'demo')
  expect(screen.getByText('You hold 3')).toBeTruthy()
  type('Quantity', '4')
  type('Price', '30')
  fireEvent.click(screen.getByRole('button', { name: 'Simulate sale' }))
  expect(screen.getByRole('alert').textContent).toContain('only what you hold')
  expect(add).not.toHaveBeenCalled()
  type('Quantity', '1')
  fireEvent.click(screen.getByRole('button', { name: 'Simulate sale' }))
  await vi.waitFor(() => expect(holdings()).toContain('DEMO216.67'))
})

test('the current price fills the form and values the holding', async () => {
  const client = createMockPaperTrades()
  await client.add({ id: crypto.randomUUID(), side: 'buy', symbol: 'KRW-BTC', quantity: 1, price: '50000000' })
  const quotes = vi.spyOn(client, 'quotes')
  render(<TradingPane client={client} active />)
  await vi.waitFor(() =>
    expect(screen.getByRole('table', { name: 'Holdings' }).textContent).toContain('+10,000,000 (+20%)'),
  )
  type('Symbol', 'krw-btc')
  fireEvent.click(await screen.findByRole('button', { name: 'Use current price' }))
  expect((screen.getByLabelText('Price') as HTMLInputElement).value).toBe('60000000')
  type('Quantity', '0.0123')
  fireEvent.click(screen.getByRole('button', { name: 'Simulate purchase' }))
  const history = await screen.findByRole('table', { name: 'Order history' })
  await vi.waitFor(() => expect(history.textContent).toContain('0.012360,000,000738,000'))
  expect(screen.getByRole('table', { name: 'Holdings' }).textContent).toContain('1.0123')
  type('Symbol', 'DEMO')
  expect(screen.queryByRole('button', { name: 'Use current price' })).toBeNull()
  expect(quotes.mock.calls.flat(2)).not.toContain('DEMO')
})

test('a hidden tab asks for no prices', async () => {
  const client = createMockPaperTrades()
  await client.add({ id: crypto.randomUUID(), side: 'buy', symbol: 'KRW-BTC', quantity: 1, price: '1' })
  const quotes = vi.spyOn(client, 'quotes')
  const view = render(<TradingPane client={client} active />)
  await vi.waitFor(() => expect(quotes).toHaveBeenCalledTimes(1))
  view.rerender(<TradingPane client={client} active={false} />)
  document.dispatchEvent(new Event('visibilitychange'))
  expect(quotes).toHaveBeenCalledTimes(1)
})

test('a fraction of a coin can be bought', async () => {
  render(<TradingPane client={createMockPaperTrades()} active />)
  type('Symbol', 'krw-btc')
  type('Quantity', '0.0123')
  type('Price', '60000000')
  fireEvent.click(screen.getByRole('button', { name: 'Simulate purchase' }))
  const history = await screen.findByRole('table', { name: 'Order history' })
  await vi.waitFor(() => expect(history.textContent).toContain('0.012360,000,000738,000'))
  expect(screen.getByRole('table', { name: 'Holdings' }).textContent).toContain('0.0123')
})
