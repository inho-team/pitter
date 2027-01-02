import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import {
  formatDateTime,
  PaperOrder,
  paperAmounts,
  paperQuantity,
  readQuantity,
  type PaperHolding,
  type PaperTradeList,
} from '@pitter/protocol'
import { ApiFailure } from '../api/api-failure.js'
import type { PitterClient } from '../api/client.js'
import { EmptyState } from '../chrome/EmptyState.js'
import { useI18n } from '../i18n/index.js'
import { ActionButton } from '../theme/ActionButton.js'
import { TextInput } from '../theme/field.js'
import { FieldGroup } from '../theme/form.js'
import './trading.css'

type Client = PitterClient['paperTrades']

/** Groups thousands and drops empty decimals without turning the exact amount into a float. */
function amount(value: string) {
  const [whole = '', part] = value.split('.')
  return whole.replace(/\B(?=(\d{3})+$)/g, ',') + (part && part !== '00' ? '.' + part : '')
}

/** The trading tab: a simulated order form and the history of simulated orders. */
export function TradingPane({ client, active }: { client: Client; active: boolean }) {
  const { t } = useI18n()
  const [data, setData] = useState<PaperTradeList>()
  const [failed, setFailed] = useState(false)
  const load = useCallback(() => {
    client.list().then(
      (next) => {
        setData(next)
        setFailed(false)
      },
      () => setFailed(true),
    )
  }, [client])
  // Orders approved in chat appear when the tab is shown again.
  useEffect(() => {
    if (active) load()
  }, [active, load])
  return (
    <section className="trade-pane" aria-label={t('trade.title')}>
      <header className="ui-head">
        <h2>{t('trade.title')}</h2>
        <span className="ui-hint">{t('trade.note')}</span>
      </header>
      <div className="trade-body">
        <OrderForm
          client={client}
          holdings={data?.holdings}
          onStale={load}
          onAdded={(next) => {
            setData(next)
            setFailed(false)
          }}
        />
        {failed && (
          <p role="alert" className="trade-error">
            {t('trade.loadFailed')}{' '}
            <ActionButton size="small" type="button" onClick={load}>
              {t('trade.retry')}
            </ActionButton>
          </p>
        )}
        {data ? (
          <>
            <h3>{t('trade.holdings')}</h3>
            <Holdings holdings={data.holdings} />
            <h3>{t('trade.history')}</h3>
            <History trades={data.trades} />
          </>
        ) : (
          !failed && <EmptyState loading />
        )}
      </div>
    </section>
  )
}

type FormProps = {
  client: Client
  /** Missing until the first load ends. The server checks a sale again. */
  holdings: PaperHolding[] | undefined
  /** The holdings on screen are out of date. */
  onStale(): void
  onAdded(data: PaperTradeList): void
}

function OrderForm({ client, holdings, onStale, onAdded }: FormProps) {
  const { t } = useI18n()
  const [side, setSide] = useState<PaperOrder['side']>('buy')
  const [symbol, setSymbol] = useState('')
  const [quantity, setQuantity] = useState('')
  const [price, setPrice] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<'trade.check' | 'trade.oversell' | 'trade.failed'>()
  // Retrying an unchanged order keeps its id, so an order whose reply was lost is not recorded twice.
  const id = useRef<string>(undefined)
  const change =
    <T,>(set: (value: T) => void) =>
    (value: T) => {
      id.current = undefined
      setError(undefined)
      set(value)
    }
  const heldOf = (name: string) => holdings?.find((x) => x.symbol === name)?.quantity ?? 0
  const held = heldOf(symbol.trim().toUpperCase())
  const count = readQuantity(quantity.trim())
  const draft = (orderId: string) =>
    PaperOrder.safeParse({ id: orderId, side, symbol: symbol.trim(), quantity: count, price: price.trim() })
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (busy) return
    id.current ??= crypto.randomUUID()
    const order = draft(id.current)
    if (!order.success) return setError('trade.check')
    if (side === 'sell' && holdings && order.data.quantity > heldOf(order.data.symbol))
      return setError('trade.oversell')
    setBusy(true)
    setError(undefined)
    try {
      onAdded(await client.add(order.data))
      id.current = undefined
      setQuantity('')
      setPrice('')
    } catch (e) {
      const oversold = e instanceof ApiFailure && e.error.code === 'conflict'
      setError(oversold ? 'trade.oversell' : 'trade.failed')
      if (oversold) onStale()
    } finally {
      setBusy(false)
    }
  }
  const valid = PaperOrder.pick({ quantity: true, price: true }).safeParse({ quantity: count, price: price.trim() })
  return (
    <form className="trade-form" onSubmit={(e) => void submit(e)}>
      <FieldGroup label={t('trade.side')}>
        <div className="trade-sides">
          {(['buy', 'sell'] as const).map((value) => (
            <ActionButton
              key={value}
              type="button"
              aria-pressed={side === value}
              disabled={busy}
              onClick={() => change(setSide)(value)}
            >
              {t(`trade.${value}`)}
            </ActionButton>
          ))}
        </div>
      </FieldGroup>
      <TextInput
        raw
        label={t('trade.symbol')}
        placeholder={t('trade.symbolPlaceholder')}
        value={symbol}
        maxLength={12}
        disabled={busy}
        onChange={change(setSymbol)}
      />
      <TextInput
        raw
        inputMode="decimal"
        label={t('trade.quantity')}
        placeholder={t('trade.quantityPlaceholder')}
        hint={side === 'sell' && holdings && symbol.trim() && t('trade.held', { n: amount(paperQuantity(held)) })}
        value={quantity}
        maxLength={15}
        disabled={busy}
        onChange={change(setQuantity)}
      />
      <TextInput
        raw
        inputMode="decimal"
        label={t('trade.price')}
        placeholder={t('trade.pricePlaceholder')}
        value={price}
        maxLength={21}
        disabled={busy}
        onChange={change(setPrice)}
      />
      <div className="trade-submit">
        <output aria-label={t('trade.total')}>
          {t('trade.total')} <strong>{valid.success ? amount(paperAmounts(valid.data).total) : '–'}</strong>
        </output>
        <ActionButton type="submit" variant="primary" disabled={busy}>
          {t(side === 'buy' ? 'trade.placeBuy' : 'trade.placeSell')}
        </ActionButton>
      </div>
      {error && (
        <p role="alert" className="trade-error">
          {t(error)}
        </p>
      )}
    </form>
  )
}

function Holdings({ holdings }: Pick<PaperTradeList, 'holdings'>) {
  const { t } = useI18n()
  if (!holdings.length) return <EmptyState>{t('trade.noHoldings')}</EmptyState>
  return (
    <div className="trade-table">
      <table aria-label={t('trade.holdings')}>
        <thead>
          <tr>
            <th scope="col">{t('trade.symbol')}</th>
            <th scope="col" data-number>
              {t('trade.heldQuantity')}
            </th>
            <th scope="col" data-number>
              {t('trade.average')}
            </th>
            <th scope="col" data-number>
              {t('trade.cost')}
            </th>
          </tr>
        </thead>
        <tbody>
          {holdings.map((row) => (
            <tr key={row.symbol}>
              <td>{row.symbol}</td>
              <td data-number>{amount(paperQuantity(row.quantity))}</td>
              <td data-number>{amount(row.average)}</td>
              <td data-number>{amount(row.cost)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function History({ trades }: Pick<PaperTradeList, 'trades'>) {
  const { t, lang } = useI18n()
  if (!trades.length) return <EmptyState>{t('trade.empty')}</EmptyState>
  return (
    <div className="trade-table">
      <table aria-label={t('trade.history')}>
        <thead>
          <tr>
            <th scope="col">{t('trade.time')}</th>
            <th scope="col">{t('trade.side')}</th>
            <th scope="col">{t('trade.symbol')}</th>
            <th scope="col" data-number>
              {t('trade.quantity')}
            </th>
            <th scope="col" data-number>
              {t('trade.price')}
            </th>
            <th scope="col" data-number>
              {t('trade.total')}
            </th>
          </tr>
        </thead>
        <tbody>
          {trades.map((trade) => (
            <tr key={trade.id}>
              <td>{formatDateTime(trade.at, lang)}</td>
              <td>{t(`trade.${trade.side}`)}</td>
              <td>{trade.symbol}</td>
              <td data-number>{amount(paperQuantity(trade.quantity))}</td>
              <td data-number>{amount(trade.price)}</td>
              <td data-number>{amount(trade.total)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
