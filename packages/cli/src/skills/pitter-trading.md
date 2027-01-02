# Pitter trading

Pitter records simulated orders only. It has no broker, exchange account, price feed or real orders. Never tell the user that an order reached a market.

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

Each holding has a symbol, quantity, average purchase price and the cost of the remaining quantity. A sale does not change the average, and nothing can be sold beyond the quantity held. There is no market price, so do not report a current value or profit.

Each entry has a time, side, symbol, quantity, price and total. The user typed the price, so do not treat it as a market price. The quantity can be a fraction, such as `0.01`. The order has no currency.

You cannot place a simulated order. Ask the user to enter it in Trading, or to send a message such as `/paper-trade buy DEMO 3 12.30` to one bot and approve it. The command runs on the computer that runs the Pitter app.
