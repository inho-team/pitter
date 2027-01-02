import { paperQuantity, PaperTradeList } from '@pitter/protocol'
import { args, json, UsageError } from './args.js'
import { call } from './client.js'
import type { Io } from './io.js'

export const tradeHelp = `  pitter trade list [--json]
  pitter trade holdings [--json]`

/** Lists simulated orders and what is still held. Only the user places them, on screen or by approving a chat request. */
export async function trade(command: string | undefined, argv: string[], io: Io): Promise<number> {
  if (command !== 'list' && command !== 'holdings') throw new UsageError('Use trade list or holdings.')
  const { values } = args(argv, { json }, 0)
  const data = await call(io, 'GET', '/paper-trades', PaperTradeList)
  if (values.json)
    io.out(JSON.stringify(command === 'list' ? { trades: data.trades } : { holdings: data.holdings }) + '\n')
  else if (command === 'holdings')
    io.out(
      data.holdings.map((h) => [h.symbol, paperQuantity(h.quantity), h.average, h.cost].join('  ') + '\n').join('') ||
        'No simulated holdings.\n',
    )
  else
    io.out(
      data.trades
        .map(
          (t) =>
            [new Date(t.at).toISOString(), t.side, t.symbol, paperQuantity(t.quantity), t.price, t.total].join('  ') +
            '\n',
        )
        .join('') || 'No simulated orders.\n',
    )
  return 0
}
