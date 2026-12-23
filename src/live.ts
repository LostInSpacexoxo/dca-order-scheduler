import { parse } from 'lossless-json';
import type { Pair } from './venues/shared.js';

// Override the SDKs' default JSON decoding before a numeric tick or multiplier
// can pass through a JavaScript double. Small integers also serve as IDs/statuses.
export const network = {
  timeout: 12_000,
  maxRedirects: 0,
  transformResponse: [(body: string) => parse(body, null, token =>
    /^-?\d{1,15}$/.test(token) ? Number(token) : token)]
};

export async function loadLive(p: Pair): Promise<unknown> {
  const spot = p.market === 'spot';
  const dash = `${p.base}-${p.quote}`;
  switch (p.exchange) {
    case 'gateio': {
      const { RestClient } = await import('gateio-api');
      const client = new RestClient({}, {
        ...network,
        transformRequest: [(_body, headers) => {
          headers.set('X-Gate-Size-Decimal', '1');
          return undefined;
        }]
      });
      const instrument = `${p.base}_${p.quote}`;
      if (spot) return client.getSpotCurrencyPair({ currency_pair: instrument });
      if (p.quote !== 'USDT') throw new Error('Gate perps require USDT quote');
      return client.getFuturesContract({ settle: 'usdt', contract: instrument });
    }
    case 'kucoin': {
      const { SpotClient, FuturesClient } = await import('kucoin-api');
      if (spot) return (await new SpotClient({}, network).getSymbol({ symbol: dash })).data;
      return (await new FuturesClient({}, network).getSymbols()).data;
    }
    case 'coinbase': {
      const { CBAdvancedTradeClient, CBAdvancedTradeGlobalClient } = await import('coinbase-api');
      if (spot) return new CBAdvancedTradeClient({}, network).getPublicProduct({ product_id: dash });
      return new CBAdvancedTradeGlobalClient({}, network).getInstruments({ currency: 'any', kind: 'future', expired: false });
    }
    case 'kraken': {
      const { SpotClient, DerivativesClient } = await import('@siebly/kraken-api');
      if (spot) return (await new SpotClient({}, network).getAssetPairs()).result;
      return (await new DerivativesClient({}, network).getInstruments()).instruments;
    }
    case 'htx': {
      const { SpotClient, FuturesClient } = await import('@siebly/htx-api');
      if (spot) return (await new SpotClient({}, network).getMarketSymbolsSettings({ symbols: (p.base + p.quote).toLowerCase() })).data;
      return (await new FuturesClient({}, network).getLinearSwapContractInfo({ contract_code: dash })).data;
    }
    case 'hyperliquid': {
      const { RestClient } = await import('@siebly/hyperliquid-api');
      const client = new RestClient({}, network);
      return spot ? client.getSpotMetadata() : client.getPerpMetadata();
    }
  }
}

export async function loadBook(p: Pair, instrument: string): Promise<[unknown, unknown]> {
  const spot = p.market === 'spot';
  switch (p.exchange) {
    case 'gateio': {
      const { RestClient } = await import('gateio-api');
      const c = new RestClient({}, network);
      const [t] = spot ? await c.getSpotTicker({currency_pair: instrument}) :
        await c.getFuturesTickers({settle: 'usdt', contract: instrument});
      return [t.highest_bid, t.lowest_ask];
    }
    case 'kucoin': {
      const { SpotClient, FuturesClient } = await import('kucoin-api');
      if (spot) {
        const { data } = await new SpotClient({}, network).getTicker({symbol: instrument});
        return [data.bestBid, data.bestAsk];
      }
      const { data } = await new FuturesClient({}, network).getTicker({symbol: instrument});
      return [data.bestBidPrice, data.bestAskPrice];
    }
    case 'coinbase': {
      const { CBAdvancedTradeClient, CBAdvancedTradeGlobalClient } = await import('coinbase-api');
      if (spot) {
        const { pricebook } = await new CBAdvancedTradeClient({}, network).getPublicProductBook({product_id: instrument, limit: 1});
        return [pricebook.bids[0].price, pricebook.asks[0].price];
      }
      const t = await new CBAdvancedTradeGlobalClient({}, network).getTicker({instrument_name: instrument});
      return [t.best_bid_price, t.best_ask_price];
    }
    case 'kraken': {
      const { SpotClient, DerivativesClient } = await import('@siebly/kraken-api');
      if (spot) {
        const { result } = await new SpotClient({}, network).getTicker({pair: instrument});
        const [t] = Object.values(result);
        return [t.b[0], t.a[0]];
      }
      const { ticker } = await new DerivativesClient({}, network).getTicker({symbol: instrument});
      return [ticker.bid, ticker.ask];
    }
    case 'htx': {
      const { SpotClient, FuturesClient } = await import('@siebly/htx-api');
      const { tick } = spot ? await new SpotClient({}, network).getTicker({symbol: instrument}) :
        await new FuturesClient({}, network).getLinearSwapTicker({contract_code: instrument});
      return [tick.bid[0], tick.ask[0]];
    }
    case 'hyperliquid': {
      const { RestClient } = await import('@siebly/hyperliquid-api');
      const { levels } = await new RestClient({}, network).getOrderBook({coin: instrument});
      return [levels[0][0].px, levels[1][0].px];
    }
  }
}
