import { runBars } from './vendor/makefun-bars.ts';
import type { BarsState, Batch, OrderInput } from './vendor/makefun-bars.ts';

const SIZE = 125_000_000n;
const RUNGS = 5;
const BASE = 45n;
const STEP = 10n;
const LOOKBACK = 60;
const TP = 160n;
const SL = 300n;
const AGE = 360n;
const START = 90n;
const END = 1320n;
const MAX_SLIPPAGE_BPS = 500;

type Lot = { rung: bigint; qty: bigint; price: bigint; cost: bigint; bar: bigint };
type Asset = { highs: bigint[]; lots: Lot[] };
const assets = new Map<string, Asset>();

function asset(symbol: string): Asset {
  let a = assets.get(symbol);
  if (a === undefined) {
    a = { highs: [], lots: [] };
    assets.set(symbol, a);
  }
  return a;
}

function onBatch(state: BarsState, batch: Batch): OrderInput[] {
  // Lots change only when the harness confirms a fill.
  for (const fill of batch.fills) {
    if (fill.status !== 'filled') continue;
    const parts = fill.client_id.split('-');
    const a = asset(fill.symbol);
    if (parts[0] === 'b') {
      a.lots.push({ rung: BigInt(parts[2]), qty: BigInt(fill.qty),
        price: BigInt(fill.price), cost: BigInt(fill.notional_quote_units),
        bar: BigInt(batch.seq) });
    } else if (parts[0] === 's') {
      const i = a.lots.findIndex(lot => lot.rung === BigInt(parts[2]));
      if (i !== -1) a.lots.splice(i, 1);
    } else if (parts[0] === 'x') {
      a.lots = [];
    }
  }
  if (state.warmingUp) return [];

  for (const bar of batch.bars) {
    const highs = asset(bar.symbol).highs;
    highs.push(BigInt(bar.h));
    if (highs.length > LOOKBACK) highs.shift();
  }

  const seq = BigInt(state.seq);
  const liquidations: OrderInput[] = [];
  for (const meta of state.hello.symbols) {
    const symbol = meta.symbol;
    const { lots } = asset(symbol);
    const close = state.close(symbol);
    if (close === null || lots.length === 0) continue;
    const qty = lots.reduce((sum, lot) => sum + lot.qty, 0n);
    const cost = lots.reduce((sum, lot) => sum + lot.cost, 0n);
    const scale = 10n ** BigInt(meta.qty_scale + meta.price_scale - 6);
    if (seq >= END || qty * close * 10000n <= cost * scale * (10000n - SL)) {
      liquidations.push({ side: 'sell', symbol, qty,
        client_id: `x-${symbol}-${state.seq}`, max_slippage_bps: MAX_SLIPPAGE_BPS });
    }
  }
  if (liquidations.length > 0) return liquidations;
  if (seq >= END) return [];

  const tpSells: OrderInput[] = [];
  for (const { symbol } of state.hello.symbols) {
    const oldest = asset(symbol).lots[0];
    const close = state.close(symbol);
    if (close === null || oldest === undefined) continue;
    if (seq - oldest.bar >= AGE && close < oldest.price) {
      tpSells.push({ side: 'sell', symbol, qty: oldest.qty,
        client_id: `s-${symbol}-${oldest.rung}-${state.seq}`,
        max_slippage_bps: MAX_SLIPPAGE_BPS });
    } else if (close * 10000n >= oldest.price * (10000n + TP)) {
      tpSells.push({ side: 'sell', symbol, qty: oldest.qty,
        client_id: `s-${symbol}-${oldest.rung}-${state.seq}`,
        max_slippage_bps: MAX_SLIPPAGE_BPS });
    }
  }
  if (seq < START) return tpSells;

  let available = state.cash;
  const bought = new Map<string, bigint>();
  const buys: OrderInput[] = [];
  for (const { symbol } of state.hello.symbols) {
    bought.set(symbol, 0n);
    const bar = state.latest.get(symbol);
    const close = state.close(symbol);
    const { highs, lots } = asset(symbol);
    if (bar === undefined || close === null || highs.length === 0) continue;
    if (BigInt(bar.c) < BigInt(bar.o)) continue;
    const high = highs.reduce((max, h) => h > max ? h : max, 0n);
    const heldValue = state.value(symbol, state.positions.get(symbol)?.qty ?? 0n);
    for (let j = 0; j < RUNGS; j++) {
      const rung = BigInt(j);
      if (lots.some(lot => lot.rung === rung)) continue;
      if (close * 10000n > high * (10000n - (BASE + STEP * rung))) continue;
      if (available < SIZE) continue;
      if ((heldValue + bought.get(symbol)! + SIZE) * 10000n > BigInt(state.hello.caps.max_weight_bps) * state.equity) continue;
      buys.push({ side: 'buy', symbol, notional_quote_units: SIZE,
        max_slippage_bps: MAX_SLIPPAGE_BPS, client_id: `b-${symbol}-${j}-${state.seq}` });
      available -= SIZE;
      bought.set(symbol, bought.get(symbol)! + SIZE);
    }
  }
  while (tpSells.length + buys.length > state.hello.caps.max_orders_per_bar) buys.pop();
  return [...tpSells, ...buys];
}

await runBars({ onBatch });
