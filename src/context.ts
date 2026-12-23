import { rejectTracing } from "./broker.js";
import { exchanges, type Lookup, type VenueContext } from './types.js';
import { amount } from './venues/shared.js';
import { gate as gateio } from './venues/gate.js';
import { kucoin } from './venues/kucoin.js';
import { coinbase } from './venues/coinbase.js';
import { kraken } from './venues/kraken.js';
import { htx } from './venues/htx.js';
import { hyperliquid } from './venues/hyperliquid.js';
import { fixtures } from './fixtures.js';
import { loadBook, loadLive } from './live.js';

const parsers = { gateio, kucoin, coinbase, kraken, htx, hyperliquid };

export function pairFor({ exchange, market, symbol, fixture }: Lookup) {
  if (!exchanges.includes(exchange)) throw new Error('Unknown exchange');
  if (market !== 'spot' && market !== 'perp') throw new Error('Unknown market');
  if (fixture !== undefined && typeof fixture !== 'boolean') throw new Error('Invalid fixture flag');
  if (typeof symbol !== 'string' || !/^[a-z0-9._-]+\/[a-z0-9._-]+$/i.test(symbol)) throw new Error('Expected symbol BASE/QUOTE');
  symbol = symbol.toUpperCase();
  const [base, quote] = symbol.split('/');
  return { exchange, market, symbol, base, quote };
}

export async function fetchVenueContext(options: Lookup): Promise<VenueContext> {
  const pair = pairFor(options);
  if (!options.fixture) rejectTracing();
  const { exchange, market } = pair;
  try {
    const data = options.fixture ? fixtures[exchange][market] : await loadLive(pair);
    const rules = parsers[exchange](pair, data);
    const book = options.fixture ? ['29999.9', '30000.1'] : await loadBook(pair, rules.instrument);
    const bid = amount(book[0], 'bid'), ask = amount(book[1], 'ask');
    if (ask.lt(bid)) throw new Error('Crossed book');
    return { ...rules, bid: bid.toFixed(), ask: ask.toFixed(), referencePrice: bid.plus(ask).div(2).toFixed() };
  } catch {
    throw new Error('Public market unavailable, unsupported instrument or invalid venue rules');
  }
}
