import { RestClient } from 'gateio-api';
import { network } from '../live.js';
import { check, keys, orderId, wireNumber, type Broker } from './shared.js';
import type { Market } from '../types.js';

export function gateio(market: Market): Broker {
  const c = new RestClient(keys('GATEIO'), {...network, headers: {'X-Gate-Size-Decimal': '1'}});
  if (market === 'spot') return {
    async submit(p, text) {
      const r = await c.submitSpotOrder({currency_pair: p.instrument, side: p.side, account: 'spot', text,
        ...(p.execution === 'quote_market' ? {type: 'market', amount: p.notional} :
          {type: 'limit', price: p.price, amount: p.quantity}), time_in_force: p.orderType === 'market' ? 'ioc' : 'gtc'});
      return orderId(r.id);
    },
    async closed(o) {
      const r = await c.getSpotOrder({currency_pair: o.instrument, order_id: o.orderId});
      check(r.text === o.clientOrderId && r.currency_pair === o.instrument && r.id === o.orderId);
      return r.status === 'closed' || r.status === 'cancelled';
    },
    async cancel(o) { await c.cancelSpotOrder({currency_pair: o.instrument, order_id: o.orderId}); }
  };
  return {
    async submit(p, text) {
      const r = await c.submitFuturesOrder({settle: 'usdt', contract: p.instrument, price: p.price,
        size: wireNumber((p.side === 'sell' ? '-' : '') + p.quantity), text, tif: p.orderType === 'market' ? 'ioc' : 'gtc'});
      return orderId(r.id);
    },
    async closed(o) {
      const r = await c.getFuturesOrder({settle: 'usdt', order_id: o.orderId});
      check(r.text === o.clientOrderId && r.contract === o.instrument && orderId(r.id) === o.orderId);
      return r.status === 'finished';
    },
    async cancel(o) { await c.cancelFuturesOrder({settle: 'usdt', order_id: o.orderId}); }
  };
}
