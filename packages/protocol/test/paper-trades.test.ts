import { expect, test } from 'vitest'
import { PaperOrder, paperAmounts, paperHoldings, paperQuantity, readQuantity } from '../src/index.js'

const order = {
  id: 'e1481635-386f-4791-ac5a-12be90d52740',
  side: 'buy',
  symbol: 'demo',
  quantity: 0.00000001,
  price: '0.00000001',
}

test('quantities survive a round trip through an order without exponent notation', () => {
  for (const text of ['0.00000001', '0.00000123', '999998.99999999', '999999']) {
    const parsed = PaperOrder.parse({ ...order, quantity: readQuantity(text) })
    expect(parsed.symbol).toBe('DEMO')
    expect(paperQuantity(parsed.quantity)).toBe(text)
  }
  expect(readQuantity('0.000000001')).toBeUndefined()
  expect(readQuantity('1e-8')).toBeUndefined()
  for (const quantity of [0, -1, 0.000000001, 999999.1]) {
    expect(PaperOrder.safeParse({ ...order, quantity }).success).toBe(false)
  }
})

test('orders and amount calculations reject the same out-of-range prices', () => {
  for (const price of ['0.00000000', '0.000000001', '1000000000000', '1e-8']) {
    expect(PaperOrder.safeParse({ ...order, price }).success).toBe(false)
    expect(() => paperAmounts({ ...order, price })).toThrow('Invalid paper order price')
  }
})

test('totals round half up at the eighth decimal place and retain large prices exactly', () => {
  expect(paperAmounts({ ...order, price: '0.49999999' }).total).toBe('0.00')
  expect(paperAmounts({ ...order, price: '0.5' })).toEqual({ price: '0.50', total: '0.00000001' })
  expect(paperAmounts({ quantity: 2, price: '999999999999.99999999' })).toEqual({
    price: '999999999999.99999999',
    total: '1999999999999.99999998',
  })
})

test('a partial sale allocates cost per symbol before rounding the displayed average', () => {
  const orders = [
    { side: 'buy', symbol: 'Z', quantity: 0.25, total: '0.10' },
    { side: 'buy', symbol: 'A', quantity: 1, total: '1.005' },
    { side: 'buy', symbol: 'Z', quantity: 0.5, total: '0.40' },
    { side: 'sell', symbol: 'Z', quantity: 0.25, total: '3.00' },
  ] as const
  expect(paperHoldings([...orders])).toEqual([
    { symbol: 'A', quantity: 1, average: '1.01', cost: '1.01' },
    { symbol: 'Z', quantity: 0.5, average: '0.66666666', cost: '0.33333333' },
  ])
  expect(paperHoldings([...orders, { side: 'sell', symbol: 'Z', quantity: 0.5, total: '0.50' }])).toEqual([
    { symbol: 'A', quantity: 1, average: '1.01', cost: '1.01' },
  ])
})
