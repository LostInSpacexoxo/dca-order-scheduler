export const exchanges = ['gateio', 'kucoin', 'coinbase', 'kraken', 'htx', 'hyperliquid'] as const;
export type Exchange = typeof exchanges[number];
export type Market = 'spot' | 'perp';
export type Side = 'buy' | 'sell';

export interface InstrumentRules {
  exchange: Exchange;
  market: Market;
  symbol: string;
  instrument: string;
  base: string;
  quote: string;
  priceTick: string | null;
  priceTiers?: {from: string; tick: string}[];
  priceSignificantFigures: number | null;
  /** Base units on spot, contract counts on perp. minQty and maxQty use the same unit. */
  qtyStep: string;
  contractSize: string;
  minQty: string | null;
  maxQty: string | null;
  minNotional: string | null;
  /** Quote increment and quote ceiling for native quote-funded market buys. */
  quoteStep: string | null;
  maxMarketFunds: string | null;
  priceDecimals: number;
  qtyDecimals: number;
}

export interface Lookup {
  exchange: Exchange;
  market: Market;
  symbol: string;
  fixture?: boolean;
}

export interface DcaOptions extends Lookup {
  side: Side;
  quoteAmount: string;
  interval: number | string;
  runs: number;
  orderType?: 'limit' | 'market';
  limitOffsetBps?: string;
  minPrice?: string;
  maxPrice?: string;
  maxOrderNotional?: string;
  maxTotalNotional?: string;
  maxOpenOrders?: number;
}

export interface VenueContext extends InstrumentRules {
  bid: string;
  ask: string;
  referencePrice: string;
}
