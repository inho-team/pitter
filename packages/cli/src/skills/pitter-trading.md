# Pitter trading

Pitter records simulated orders only. It has no broker, exchange account or real orders. Never tell the user that an order reached a market.

Read the history, newest first:

```bash
pitter trade list
pitter trade list --json
```

Read what is still held:

```bash
pitter trade holdings
pitter trade holdings --json
```

Each holding has a symbol, quantity, average purchase price and the cost of the remaining quantity. A sale does not change the average, and nothing can be sold beyond the quantity held.

Each entry has a time, side, symbol, quantity, price and total. The user typed the price, so do not treat it as a market price. The quantity can be a fraction, such as `0.01`. The order has no currency.

Read current prices:

```bash
pitter trade quote KRW-BTC BTCUSDT --json
```

Write Upbit pairs as `KRW-BTC` and Binance pairs as `BTCUSDT`. Stocks have no prices here. `unknown` means neither exchange lists the symbol, and `failed` means the exchange did not answer. Say so instead of guessing a price. Prices are the last trade when Pitter asked, they move at any time, and a value worked out from them leaves out fees and taxes. Do not turn them into buy or sell advice.

You cannot place a simulated order. Ask the user to enter it in Trading, or to send a message such as `/paper-trade buy DEMO 3 12.30` to one bot and approve it. The command runs on the computer that runs the Pitter app.
