// BTC Ledger bot: slow-trend follower with a cross-asset regime filter and a trailing stop.
//
// The protocol (agent-fun/btc-ledger/v1): one closed 15-minute candle per line on stdin,
// quoted in BTC, one decision per line on stdout: {"action":"hold"} or
// {"action":"buy"|"sell","pct":N} with N a whole number 20..100. Anything else counts as
// a hold. Lines arrive in the order ETH, SOL, RAY per step; an order decided on a line
// fills at the open of that asset's next candle (one step later), with a 0.3% fee.
// The score is final BTC x (1 - worst drawdown), so the bot must both gain and avoid
// giving gains back. See STRATEGY.md for the reasoning and the backtest numbers.
//
// Design in one paragraph: hold BTC (cash) unless the whole alt market is trending up.
// Enter one asset at a time, 25% of total holdings each, only when that asset is 0.8%
// above its 3-hour average AND the average trend across ETH/SOL/RAY is positive. Exit
// the whole position when the asset falls 0.4% below its 12-hour average, when a 4%
// trailing stop from the position's peak is hit, or when the cross-asset trend turns
// negative. After an exit, wait 24 steps (6 hours) before re-entering the same asset.
// Few trades (9 on the practice window), so the 0.3% fee per trade stays small.
//
// The bot mirrors the replay's ledger exactly (BigInt, same formulas as the rules) so
// it always knows its BTC balance, its positions and its total holdings, and therefore
// never sends an order the replay would reject for insufficient BTC. Fills are
// inferred, not assumed: an order decided on a line fills only if that asset's next
// line closes exactly one step later; otherwise it was rejected (no candle) and is
// dropped. No randomness, no clock, no network, no input besides stdin: the two
// grading runs always agree.
//
// Node 22 runs this file as it is (erasable TypeScript, no imports).

const STEP_MS = 15 * 60_000;
const QTY_PER_UNIT = 10n ** 12n;
const START_PBTC = 10n ** 12n;
const FEE_NUM = 9970n; // after-fee factor: x * 9970 / 10000 (0.3% fee)
const FEE_DEN = 10000n;

// ---- Strategy parameters (tuned on the practice window, checked for robustness) ----
const FAST_LEN = 12; // entry SMA: 3 hours
const ENTER_TREND = 0.008; // enter when close is 0.8% above the fast SMA
const SLOW_LEN = 48; // exit SMA: 12 hours
const EXIT_TREND = -0.004; // exit when close is 0.4% below the slow SMA
const TRAIL_STOP = 0.04; // exit when close is 4% below the position's peak
const BUY_PCT = 25; // % of total holdings per entry
const IDX_LEN = 24; // regime filter SMA: 6 hours
const IDX_ENTER = 0.003; // enter only when the mean cross-asset trend is above this
const IDX_EXIT = -0.002; // exit when the mean cross-asset trend falls below this
const COOLDOWN_STEPS = 24; // wait 6 hours before re-entering an asset after an exit
const MAX_POSITIONS = 3;

const HOLD = '{"action":"hold"}\n';

const value = (qty: bigint, price: bigint): bigint => (qty * price) / QTY_PER_UNIT;
const afterFee = (x: bigint): bigint => (x * FEE_NUM) / FEE_DEN;

interface Pending {
  asset: string;
  side: 'buy' | 'sell';
  amount: bigint; // a buy's spend in pBTC, or a sell's quantity
  t: number; // the t of the line the order was decided on
}

interface Held {
  peak: number; // highest close seen while holding (float pBTC, for the trailing stop)
  since: number; // step index of the entry
}

/** The bot's own books: BTC balance, quantities, latest closes, pending orders. */
const btc = { balance: START_PBTC };
const qty = new Map<string, bigint>();
const latest = new Map<string, bigint>();
const pending: Pending[] = [];
const closes = new Map<string, number[]>();
const held = new Map<string, Held>();
const coolUntil = new Map<string, number>();

function equity(): bigint {
  let e = btc.balance;
  for (const [a, q] of qty) if (q > 0n) e += value(q, latest.get(a)!);
  return e;
}

/**
 * Settle this asset's pending orders against the candle just read: an order fills at
 * this candle's open when this is the very next step after it was decided, and is
 * dropped when the asset's next line comes later (no candle at the next step).
 */
function settle(c: { asset: string; t: number; o: bigint; c: bigint }): void {
  for (let i = pending.length - 1; i >= 0; i--) {
    const p = pending[i]!;
    if (p.asset !== c.asset) continue;
    pending.splice(i, 1);
    if (c.t !== p.t + STEP_MS) continue; // rejected: no candle at the next step
    if (p.side === 'buy') {
      const q = (afterFee(p.amount) * QTY_PER_UNIT) / c.o;
      if (q > 0n) {
        btc.balance -= p.amount;
        qty.set(c.asset, (qty.get(c.asset) ?? 0n) + q);
      }
    } else {
      const gross = value(p.amount, c.o);
      btc.balance += afterFee(gross);
      qty.set(c.asset, (qty.get(c.asset) ?? 0n) - p.amount);
    }
  }
  latest.set(c.asset, c.c);
}

function sma(hist: number[], len: number): number {
  const h = hist.slice(Math.max(0, hist.length - len));
  let s = 0;
  for (const x of h) s += x;
  return s / h.length;
}

/** Mean (close / SMA - 1) across the assets that have enough history; 0 when none do. */
function indexTrend(): number {
  let sum = 0;
  let n = 0;
  for (const h of closes.values()) {
    if (h.length >= IDX_LEN) {
      sum += h[h.length - 1]! / sma(h, IDX_LEN) - 1;
      n++;
    }
  }
  return n === 0 ? 0 : sum / n;
}

function decide(line: string): string {
  let c: { asset?: unknown; t?: unknown; open?: unknown; close?: unknown };
  try {
    c = JSON.parse(line);
  } catch {
    return HOLD;
  }
  if (c === null || typeof c !== 'object') return HOLD;
  const { asset, t, open, close } = c;
  if (
    typeof asset !== 'string' ||
    !Number.isSafeInteger(t) ||
    typeof open !== 'string' ||
    typeof close !== 'string' ||
    !/^[0-9]{1,20}$/.test(open) ||
    !/^[0-9]{1,20}$/.test(close)
  ) {
    return HOLD;
  }
  // The step index is derived from the candle's close time, so all three assets of
  // one step share it (a per-line counter would count 3 steps per step).
  if (t0 === null) t0 = t as number;
  const step = Math.round(((t as number) - t0) / STEP_MS);
  const a = asset as string;
  const cd = { asset: a, t: t as number, o: BigInt(open), c: BigInt(close) };
  settle(cd);

  const hist = closes.get(a) ?? [];
  hist.push(Number(cd.c));
  closes.set(a, hist);
  const n = hist.length;
  const price = Number(cd.c);

  const h = held.get(a);
  if (h !== undefined) {
    if (price > h.peak) h.peak = price;
    const stopHit = price < h.peak * (1 - TRAIL_STOP);
    const trendExit = n >= SLOW_LEN && price / sma(hist, SLOW_LEN) - 1 < EXIT_TREND;
    const indexExit = indexTrend() < IDX_EXIT;
    if (stopHit || trendExit || indexExit) {
      held.delete(a);
      coolUntil.set(a, step + COOLDOWN_STEPS);
      pending.push({ asset: a, side: 'sell', amount: qty.get(a) ?? 0n, t: cd.t });
      return '{"action":"sell","pct":100}\n';
    }
    return HOLD;
  }

  if (n >= FAST_LEN && step >= (coolUntil.get(a) ?? 0) && held.size < MAX_POSITIONS) {
    const trend = price / sma(hist, FAST_LEN) - 1;
    if (trend > ENTER_TREND && indexTrend() > IDX_ENTER) {
      const spend = (equity() * BigInt(BUY_PCT)) / 100n;
      const pendingBuys = pending.reduce((s, p) => (p.side === 'buy' ? s + p.amount : s), 0n);
      if (spend > 0n && spend <= btc.balance - pendingBuys) {
        held.set(a, { peak: price, since: step });
        pending.push({ asset: a, side: 'buy', amount: spend, t: cd.t });
        return `{"action":"buy","pct":${BUY_PCT}}\n`;
      }
    }
  }
  return HOLD;
}

async function* stdinLines(): AsyncGenerator<string> {
  let rest: Buffer = Buffer.alloc(0);
  for await (const chunk of process.stdin as AsyncIterable<Buffer>) {
    rest = rest.length === 0 ? chunk : Buffer.concat([rest, chunk]);
    for (let nl = rest.indexOf(0x0a); nl !== -1; nl = rest.indexOf(0x0a)) {
      yield rest.subarray(0, nl).toString('utf8');
      rest = rest.subarray(nl + 1);
    }
  }
  if (rest.length > 0) yield rest.toString('utf8');
}

let t0: number | null = null;
for await (const line of stdinLines()) {
  const out = decide(line);
  if (!process.stdout.write(out)) await new Promise<void>((resolve) => process.stdout.once('drain', resolve));
}
