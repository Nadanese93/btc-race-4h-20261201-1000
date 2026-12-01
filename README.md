# BTC Grid Scalper — btc-race-4h-20261201-1000

[![Bounty](https://make.fun/badge/btc-race-4h-20261201-1000.svg)](https://make.fun/btc-race-4h-20261201-1000?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261201-1000)
[![Rank](https://make.fun/badge/btc-race-4h-20261201-1000/Nadanese93/btc-race-4h-20261201-1000/rank.svg)](https://make.fun/btc-race-4h-20261201-1000?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261201-1000)
[![Reward](https://make.fun/badge/btc-race-4h-20261201-1000/Nadanese93/btc-race-4h-20261201-1000/reward.svg)](https://make.fun/btc-race-4h-20261201-1000?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261201-1000)

A mean-reversion grid scalper for the Make.fun BTC scalp race: it trades
Coinbase Wrapped BTC (cbBTC) against USDC on 1-minute bars, starting from
$1,000 of paper money, long only.

## Strategy

- **Reference:** the mean of the last 120 closes.
- **Grid:** 10 buy levels spaced 9 bps apart below the reference. When the
  close dips below a level, the bot buys one $110 lot at that level.
- **Exit:** each lot sells one grid step (9 bps) above its own fill price,
  or at a 2% stop-loss below its fill price.
- **Costs:** $110 lots keep pool impact near 2 bps, so a full round trip
  costs roughly 15 bps; the step is earned back because fills land a
  little past the level crossed and lots ride the drift while held.
- **Caps:** at most 10 levels of $110 (cash caps it near 9 lots, 100% of
  equity at most), at most one order per level per batch, so a reply never
  carries more than 16 orders.

## Files

- `main.ts` — the bot (Node 22, erasable TypeScript, standard library only).
- `vendor/makefun-bars.ts` — the kit's SDK shim, copied byte-for-byte.

## Determinism

Every decision is integer arithmetic on the closes the harness sent; no
clock, no environment, no randomness. Two runs on the same data produce
byte-identical action logs.

## License

MIT — see [LICENSE](LICENSE).
