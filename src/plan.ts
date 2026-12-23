import { D, decimal } from './decimal.js';
import { fetchVenueContext, pairFor } from './context.js';
import type { DcaOptions, VenueContext } from './types.js';

export function positiveInteger(value: number, name: string) {
  if (!Number.isSafeInteger(value) || value < 1) throw new Error(`${name} must be a positive integer`);
  return value;
}

function intervalMs(raw: number | string) {
  if (typeof raw === 'number') return positiveInteger(raw, 'interval');
  if (typeof raw !== 'string') throw new Error('Invalid interval');
  const match = /^(\d+)(ms|s|m|h|d)?$/.exec(raw);
  if (!match) throw new Error('Invalid interval');
  const units: Record<string, number> = { ms: 1, s: 1000, m: 60000, h: 3600000, d: 86400000 };
  return positiveInteger(Number(match[1]) * units[match[2] ?? 'ms'], 'interval');
}

export function settings(o: DcaOptions) {
  const {exchange, market, symbol} = pairFor(o);
  if (o.side !== 'buy' && o.side !== 'sell') throw new Error('Invalid side');
  const orderType = o.orderType ?? 'limit';
  if (orderType !== 'limit' && orderType !== 'market') throw new Error('Invalid order type');
  const bps = decimal(o.limitOffsetBps ?? '10', 'limitOffsetBps');
  if (bps.abs().gte(10000)) throw new Error('Offset must be between -10000 and 10000 bps');
  const positive = (v: string, label: string) => {
    const n = decimal(v, label);
    if (!n.isPositive() || n.isZero()) throw new Error(`${label} must be positive`);
    return n.toFixed();
  };
  const minPrice = o.minPrice === undefined ? undefined : positive(o.minPrice, 'minPrice');
  const maxPrice = o.maxPrice === undefined ? undefined : positive(o.maxPrice, 'maxPrice');
  if (minPrice && maxPrice && new D(minPrice).gt(maxPrice)) throw new Error('Inverted price guard');
  return {
    exchange, market, symbol, fixture: o.fixture ?? false, side: o.side,
    quoteAmount: positive(o.quoteAmount, 'quoteAmount'), interval: intervalMs(o.interval),
    runs: positiveInteger(o.runs, 'runs'), orderType, limitOffsetBps: bps.toFixed(), minPrice, maxPrice,
    maxOrderNotional: positive(o.maxOrderNotional === undefined ? '100' : o.maxOrderNotional, 'maxOrderNotional'),
    maxTotalNotional: positive(o.maxTotalNotional === undefined ? '500' : o.maxTotalNotional, 'maxTotalNotional'),
    maxOpenOrders: positiveInteger(o.maxOpenOrders === undefined ? 1 : o.maxOpenOrders, 'maxOpenOrders')
  };
}
export type Settings = ReturnType<typeof settings>;

export function preview(o: Settings, context: VenueContext) {
  const {referencePrice, qtyStep, contractSize} = context;
  const ref = new D(referencePrice);
  const buy = o.side === 'buy';
  const market = o.orderType === 'market';
  const offset = new D(o.limitOffsetBps).div(10000);
  const raw = market ? new D(buy ? context.ask : context.bid) : ref.times(buy ? offset.neg().plus(1) : offset.plus(1));
  // Hyperliquid accepts integer prices at any magnitude. Fractional prices
  // have both a five-significant-figure limit and an asset decimal limit.
  const tick = context.priceTick ? new D(context.priceTick) :
    new D(10).pow(Math.min(0, Math.max(-context.priceDecimals, raw.e - 4)));
  const upward = buy === market;
  const snap = (value: typeof raw, grid: typeof raw) =>
    value.toNearest(grid, upward ? D.ROUND_CEIL : D.ROUND_FLOOR);
  let price = snap(raw, tick);
  // A rounded-up candidate can cross into a coarser price tier.
  for (const tier of context.priceTiers ?? []) {
    if (price.lt(tier.from)) break;
    price = snap(raw, new D(tier.tick));
  }
  if (price.lte(0)) throw new Error('Price rounds to zero');
  const quoteFunded = market && buy && o.market === 'spot' && o.exchange !== 'hyperliquid';
  const funds = new D(o.quoteAmount);
  const spend = quoteFunded && context.quoteStep ? funds.divToInt(context.quoteStep).times(context.quoteStep) : funds;
  const qty = spend.divToInt(price.times(contractSize).times(qtyStep)).times(qtyStep);
  const base = qty.times(contractSize), notional = quoteFunded ? spend : base.times(price);
  let status: 'planned' | 'skipped_price_guard' | 'cap_blocked' | 'error' = 'planned';
  let reason: string | null = null;
  if ((o.minPrice && ref.lt(o.minPrice)) || (o.maxPrice && ref.gt(o.maxPrice))) {
    status = 'skipped_price_guard';
  } else if (new D(o.quoteAmount).gt(o.maxOrderNotional) || notional.gt(o.maxTotalNotional)) {
    status = 'cap_blocked';
    reason = 'Notional cap';
  } else if (qty.isZero() || qty.lt(context.minQty ?? '0') || (context.maxQty && qty.gt(context.maxQty)) ||
      (quoteFunded && context.maxMarketFunds && notional.gt(context.maxMarketFunds)) || notional.lt(context.minNotional ?? '0')) {
    status = 'error';
    reason = 'Order outside venue size or notional limits';
  }
  return {exchange: o.exchange, market: o.market, symbol: o.symbol, instrument: context.instrument,
    side: o.side, orderType: o.orderType, execution: quoteFunded ? 'quote_market' : market ? 'limit_ioc' : 'limit_gtc', referencePrice, price: price.toFixed(), quantity: qty.toFixed(),
    baseQuantity: base.toFixed(), notional: notional.toFixed(), runs: o.runs, intervalMs: o.interval, status, reason};
}
export type OrderPlan = ReturnType<typeof preview>;
export async function planDca(options: DcaOptions) {
  const o = settings(options);
  const plan = preview(o, await fetchVenueContext(o));
  const eligible = plan.status === 'planned' ? D.min(o.runs, new D(o.maxTotalNotional).divToInt(plan.notional)) : new D(0);
  return {...plan, budgetedRuns: eligible.toNumber(), projectedNotional: eligible.times(plan.notional).toFixed()};
}
