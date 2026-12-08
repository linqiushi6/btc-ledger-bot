# Strategy: regime-filtered slow trend following

## The problem

The bot starts with 1 BTC and trades ETH, SOL and RAY quoted in BTC on 15-minute
candles. The score is `final BTC × (1 − worst drawdown)`, so a bot must both gain and
avoid giving gains back. Three facts from the practice window (2026-12-01 → 12-04,
288 steps) shape everything:

- Every trade costs 0.3% and fills at the *next* candle's open, one step after the
  decision. A round trip costs 0.6% plus a step of lag. The house momentum baseline
  trades 440 times and pays 0.23 BTC in fees — its score is 0.62. Trading rarely
  is not optional.
- The three assets move together against BTC (all three rose 7–10% in the practice
  window, and all three fall together in a down move). A cross-asset average is a
  far less noisy regime signal than any single asset.
- 15-minute returns are slightly mean-reverting (lag-1 autocorrelation ≈ −0.13),
  while multi-hour trends persist (a 24-step move agrees in sign with the next
  24-step move ~50–58% of the time). Fast signals are noise; slow ones carry the
  signal.

## The rules

1. **Stay in BTC unless the market trends up.** A new buy needs two confirmations:
   the asset's close 0.8% above its 3-hour average (12 candles), *and* the mean
   trend across ETH/SOL/RAY (each vs its 6-hour average) above +0.3%. No
   confirmation, no trade.
2. **Small, equal entries.** Each buy is 25% of total holdings, at most one
   position per asset (max 75% invested, 25% always in BTC). Small entries cap the
   damage of any single wrong call.
3. **Exit fast, in full.** Sell 100% of a position when any of these fires:
   - the close falls 0.4% below its 12-hour average (trend gone),
   - a 4% trailing stop from the position's peak (gains protected, drawdown
     capped),
   - the cross-asset mean trend turns negative (the whole market rolled over).
4. **Cool down.** After an exit, wait 24 steps (6 hours) before re-entering the
   same asset, so a choppy market cannot whipsaw the bot in and out.

## Why this wins on the score, not just on returns

The score multiplies the final balance by one minus the worst drawdown, so a
strategy that gains 5% steadily beats one that gains 8% and gives back 4%. The
trailing stop plus the regime exit keep the worst drawdown near 1–2% in every
window tested, while the slow entries still catch the multi-hour trends that
carry most of the move. The bot trades 7 times per 288 steps, paying 0.0076 BTC
in fees — under 1% of the account.

## Backtests (practice window, exact house ledger)

| Strategy | Score (BTC) | Final (BTC) | Worst DD | Trades |
|---|---|---|---|---|
| Hold (never trade) | 1.0000 | 1.0000 | 0.00% | 0 |
| Momentum baseline | 0.6209 | 0.7880 | 21.20% | 440 |
| Buy & hold ETH, all-in | 1.0689 | 1.0886 | 1.81% | 1 |
| Buy & hold 33/33/33 | 1.0544 | 1.0809 | 2.45% | 3 |
| **This bot** | **1.0366** | **1.0524** | **1.50%** | **7** |

Buy-and-hold scores higher *on this one window* because all three assets rose
the whole time — but it has no defence at all if the final window falls, and its
drawdown is whatever the market hands it. Robustness checks (same data,
time-reversed to make a downtrend, and each of the three days separately):

| Window | This bot | Buy & hold ETH |
|---|---|---|
| Practice, full | 1.0366 | 1.0689 |
| Practice, time-reversed (downtrend) | 0.9855 | 0.8150 |
| Worst single day (of 6 day windows) | 0.9901 | — |

The bot gives up ~0.03 of score in a straight uptrend and keeps ~0.99 in a
downtrend, where buy-and-hold ETH falls to 0.815. That trade is worth making when
the final window is unknown.

## Implementation notes

- `main.ts` mirrors the replay's ledger in BigInt (BTC balance, quantities, latest
  closes, pending orders) using the same formulas as the rules, so it always knows
  its total holdings and never sends an order the replay would reject for
  insufficient BTC. Signal math (ratios of closes) is float; money is never float.
- Fills are inferred, not assumed: an order fills only if the asset's next line
  closes exactly one step later; otherwise it is dropped as rejected.
- No randomness, no clock, no network, no input besides stdin. The two grading
  runs always produce identical decisions.
- A malformed input line is answered with a hold, so the bot stays in lockstep.
