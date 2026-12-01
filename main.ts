// Mean-reversion grid scalper for btc-race-4h-20261201-1000.
//
// Idea: cbBTC on 1-minute bars oscillates a few basis points around a slow
// trailing mean. The bot lays a ladder of buy levels below that mean and
// sells each lot back one grid step above its own fill price, so every
// completed round trip harvests one grid step of mean reversion. Buys are
// $110 lots so the pool impact per fill stays near 2 bps and a full round
// trip costs roughly 15 bps; the 9 bp step is earned back because a fill
// lands a little past the level it crossed (the bar that triggers the buy
// usually keeps moving the same way into the next bar's open, where the
// order fills) and because lots ride the drift while they are held. $110
// (not the $100 minimum) is deliberate: a lot sold at its 2% stop is still
// worth about $108, above the $100 minimum sell notional, so the stop can
// actually execute even while other lots are held.
//
// A per-lot stop-loss 2% under its fill price caps the drawdown if the
// market runs away down instead of reverting. The bot is long only, holds
// at most 10 levels of $110 (cash caps it near 9 lots, never more than
// 100% of equity), and sends at most one order per level per batch, so a
// reply never carries more than 16 orders.
//
// Determinism: every decision is integer arithmetic on the closes the
// harness sent in each batch. No clock, no environment, no randomness.
//
// Protocol: the harness sends one hello, then one batch per closed bar,
// then done. Each batch carries the bar that just closed, the fills of the
// orders decided on the previous batch, and the account. The bot answers
// every batch with exactly one reply echoing its seq, carrying its orders.
// Orders decided on a batch fill at the next bar's open (1-bar latency).

import { runBars } from './vendor/makefun-bars.ts';
import type { BarsState, Batch } from './vendor/makefun-bars.ts';

const SYMBOL = 'CBBTC';

// --- tuned parameters (grid search on the frozen 24h dev window) ---
const REF_BARS = 120; // closes in the trailing reference mean
const STEP_BPS = 9; // grid spacing, in basis points (buy step == sell step)
const LEVELS = 10; // buy levels below the reference mean
const LOT_QUOTE_UNITS = 110_000_000n; // $110 per lot, in micro-USDC
const STOP_BPS = 200; // per-lot stop-loss: 2% below its fill price
const MAX_SLIP_BPS = 150; // max slippage vs the latest close, in bps

interface Lot {
  id: string;
  level: number;
  qty: bigint; // base units (qty_scale 8)
  buyPx: bigint; // fill price (price_scale 5)
  sellPx: bigint; // buyPx one grid step up
  stopPx: bigint; // buyPx 2% down
}

const closes: bigint[] = [];
let closeSum = 0n;
const lots = new Map<string, Lot>();
const pendingBuys = new Map<string, number>(); // buy client_id -> level
const pendingSells = new Map<string, string>(); // sell client_id -> lot id

function foldFills(state: BarsState, batch: Batch): void {
  for (const fill of batch.fills) {
    if (fill.status !== 'filled') {
      pendingBuys.delete(fill.client_id);
      pendingSells.delete(fill.client_id);
      continue;
    }
    if (fill.side === 'buy') {
      const level = pendingBuys.get(fill.client_id);
      pendingBuys.delete(fill.client_id);
      if (level === undefined) continue;
      const buyPx = BigInt(fill.price);
      const id = `L${fill.decided_bar}-${level}`;
      lots.set(id, {
        id,
        level,
        qty: BigInt(fill.qty),
        buyPx,
        sellPx: (buyPx * BigInt(10_000 + STEP_BPS)) / 10_000n,
        stopPx: (buyPx * BigInt(10_000 - STOP_BPS)) / 10_000n,
      });
    } else {
      const lotId = pendingSells.get(fill.client_id);
      pendingSells.delete(fill.client_id);
      if (lotId !== undefined) lots.delete(lotId);
    }
  }
  void state;
}

function decide(state: BarsState, batch: Batch) {
  foldFills(state, batch);
  const bar = batch.bars.find((b) => b.symbol === SYMBOL);
  if (bar === undefined) return [];
  const close = BigInt(bar.c);
  closes.push(close);
  closeSum += close;
  if (closes.length > REF_BARS) closeSum -= closes.shift() as bigint;
  if (state.warmingUp || closes.length < REF_BARS) return [];

  const ref = closeSum / BigInt(REF_BARS);
  const orders: { side: 'buy' | 'sell'; symbol: string; notional_quote_units?: bigint; qty?: bigint; max_slippage_bps: number; client_id: string }[] = [];

  // Sell first: any lot whose take-profit step or stop-loss the close reached.
  for (const lot of lots.values()) {
    if (close >= lot.sellPx || close <= lot.stopPx) {
      const clientId = `s${lot.id}-${state.seq}`;
      pendingSells.set(clientId, lot.id);
      orders.push({ side: 'sell', symbol: SYMBOL, qty: lot.qty, max_slippage_bps: MAX_SLIP_BPS, client_id: clientId });
    }
  }

  // Buy: one lot per level the close sits below, while cash lasts.
  const heldLevels = new Set<number>();
  for (const lot of lots.values()) heldLevels.add(lot.level);
  for (const level of pendingBuys.values()) heldLevels.add(level);
  let spend = 0n;
  for (let level = 1; level <= LEVELS; level++) {
    if (heldLevels.has(level)) continue;
    const levelPx = (ref * BigInt(10_000 - level * STEP_BPS)) / 10_000n;
    if (close >= levelPx) continue;
    if (spend + LOT_QUOTE_UNITS > state.cash) break;
    const clientId = `b${state.seq}-${level}`;
    pendingBuys.set(clientId, level);
    orders.push({ side: 'buy', symbol: SYMBOL, notional_quote_units: LOT_QUOTE_UNITS, max_slippage_bps: MAX_SLIP_BPS, client_id: clientId });
    spend += LOT_QUOTE_UNITS;
    heldLevels.add(level);
  }

  return orders;
}

await runBars({
  onBatch(state, batch) {
    return decide(state, batch);
  },
});
