# Stocks dip ladder

[![make.fun](https://make.fun/badge/stocks-race-24h-20261202-0400.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400)
[![rank](https://make.fun/badge/stocks-race-24h-20261202-0400/EKXr/stocks-race-24h-1202/rank.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400)
[![reward](https://make.fun/badge/stocks-race-24h-20261202-0400/EKXr/stocks-race-24h-1202/reward.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400)

[Bounty page](https://make.fun/bounty/stocks-race-24h-20261202-0400).
Badge repository `EKXr/stocks-race-24h-1202` is assumed; the coordinator must patch it if the eventual repository name differs.

Verified provenance:
`makefun anchor 018cd7248a6ae239b07223ad89f2bbc0e58c8c10 round 34462075`

Wallet: `CC4SGaBVRigtUCb3cfA7baEcNuXxE21ar9wHnFhtr54S`.

## Strategy and parameters

Independent long-only dip ladders for NVDAX, QQQX, SPYX and TSLAX, processed in hello order. All financial arithmetic uses BigInt raw prices and micro-USDC. No randomness, clock, environment reads or external dependencies.

- SIZE = 125,000,000 micro-USDC ($125); RUNGS = 5.
- BASE = 45 bps; STEP = 10 bps: rung drawdowns 45/55/65/75/85 bps below the rolling high.
- LOOKBACK = 60 bar highs, including the current bar; missing bars preserve history and the latest close.
- TP = 160 bps above each lot's own fill price; only the oldest lot per symbol may take profit in a batch.
- SL = 300 bps against total lot cost. AGE = 360 bars is a per-lot exit: when the oldest lot is at least 360 bars old AND underwater (close below its fill price), only that lot is sold; a stale lot already in profit is left to run to its TP. Whole-asset liquidation happens only on the −300 bps stop or from seq 1320.
- START = 90, first sequence eligible to buy; END = 1320, first sequence forcing liquidation and ending buys.
- MAX_SLIPPAGE_BPS = 500 on every order.
- Buys require latest close >= latest open, an unoccupied rung, sufficient harness cash, and projected symbol weight <= 5000 bps of harness equity.
- Filled buys append lots with fill quantity, price, notional cost and fill bar. Confirmed sells remove lots; rejected fills change nothing. Pending TP lots stay occupied.
- Any liquidation suppresses all TP sells and buys that batch. Otherwise TP sells precede buys; sells never fund same-batch buys. Defensive order cap = 16, dropping trailing buys if needed.
- Orders fill next open; the harness flattens remaining holdings at the final close. Starting cash $1000, fee 10 bps, modelled slippage 5 bps plus constant-product impact.

## Validation

Official local grades (kit `grade-local`, `--driver process`, on the final commit;
the dev window was graded twice with byte-identical results):

| Window | Net PnL (USDC) | Filled trades | Win rate | Max drawdown | Fees (USDC) | Net PnL at 2x fees | Rejected |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| stocks dev (this race) | +14.129072 | 49 | 0.429 | 0.012258 | 6.267284 | +7.847758 | 0 |
| BTC 24h kit dev (cross-check) | +24.005585 | 26 | 1.000 | 0.007760 | 1.509911 | +22.485950 | 0 |
| BTC 4h kit dev (cross-check) | +12.715751 | 31 | 1.000 | 0.021079 | 1.605417 | +11.103326 | 0 |

Three-window total: +$50.850. Worst window: +$12.72.

Dev-window determinism: two `grade-local` runs give identical `result_sha256`
`643fe22cc9b9648091befa3d02dc486ba76ee2b98e4bb3cf7954e8bea75c04a2` and identical
`action_log_sha256` `faf10d4aa5dec5726a4d4c64b4ec4f32270d6bd7acb9473c912e7965d0b8fec2`
(L1 reproduced). The bot's decided orders match the offline simulator's trace
order-for-order on all three windows (zero differing batches).

Per-symbol dev PnL: NVDAX +$8.769043 (35 trades), TSLAX +$5.360029 (14 trades),
QQQX and SPYX 0 trades (their 45 bps first rung is rarely reached at their
1–2 bps/minute volatility). Guardrails met on the dev window: 49 trades (≥20),
max drawdown 1.23% (≤25%).

Official stocks baseline net PnL on the same dev window: buy-and-hold +$1.96;
momentum -$36.41; ema-cross -$64.77; rsi-bollinger -$31.87; adx-momentum -$54.51;
hold-cash $0.00. This entry beats every baseline.

Two revisions after the first build, both found by diffing the simulator trace
against grade-local action logs: (1) lot age used `fill.fill_bar`, which is a
millisecond timestamp, not a bar index — now the reporting batch's seq is recorded
as the lot's bar; (2) the weight cap and order cap were hardcoded (5000 bps / 16)
instead of being read from `hello.caps` — now `max_weight_bps` and
`max_orders_per_bar` come from hello (5000 / 16 on this kit, so dev behaviour is
unchanged; the second fix restores the cross-window numbers above).

Revision #3 changed the AGE rule from whole-asset liquidation to a per-lot exit:
only the oldest lot is sold when it is ≥360 bars old and underwater; a stale lot
already in profit runs to its TP. The offline simulator compared six structural
candidates (TP oldest-eligible, per-lot age, per-lot stop, per-asset liquidation,
TP cooldown, and the adopted underwater-only per-lot age exit); the adopted form was the only candidate
that improved the three-window total (to +$50.850 from +$50.216); two other
candidates were exact no-ops and the rest were worse. Grade-local on the revised commit reproduces the simulator's PnL, trade
counts and drawdowns exactly on all three windows.

The three windows all informed parameter selection; the BTC kits are cross-window
checks, not untouched holdouts. No dynamic programming or future-bar input is used.

Run with Node 22: `node main.ts`. Vendored SDK SHA-256: `9677370b0ab7e759c486a929afc95a11fb0fb32c7ec37053d3ebabd426aec5c8`.
