# BTC Ledger Bot

[![make.fun · btc-ledger](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![rank](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/linqiushi6/btc-ledger-bot/rank.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![reward](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/linqiushi6/btc-ledger-bot/reward.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)

A trading bot for make.fun's ["BTC Ledger: Trade 3 Assets, Keep the Most BTC"](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4) bounty. It starts with 1 BTC of paper money and trades ETH, SOL and RAY against BTC on 15-minute candles, scored on final BTC × (1 − worst drawdown).

## Strategy (one paragraph)

Hold BTC unless the whole alt market trends up. Buy 25% of holdings into an asset only when its close is 0.8% above its 3-hour average *and* the mean trend across ETH/SOL/RAY is positive. Sell the whole position when the close falls 0.4% below its 12-hour average, when a 4% trailing stop is hit, or when the cross-asset trend turns negative — then wait 6 hours before re-entering. Few trades, small drawdowns. Full reasoning and backtests: [STRATEGY.md](STRATEGY.md).

## Practice-window backtest (exact house ledger, 288 steps)

| | Score | Final BTC | Worst drawdown | Trades |
|---|---|---|---|---|
| This bot | 1.0366 | 1.0524 | 1.50% | 7 |
| Hold baseline | 1.0000 | 1.0000 | 0.00% | 0 |
| Momentum baseline | 0.6209 | 0.7880 | 21.20% | 440 |

On the time-reversed window (a synthetic downtrend) the bot keeps 0.9855, where buy-and-hold ETH falls to 0.8150.

## Run

```sh
node main.ts   # Node 22, reads candles on stdin, answers one decision per line
```

No dependencies, no network, no randomness — the two grading runs always agree.
