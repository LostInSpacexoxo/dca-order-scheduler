import { SpotClient, FuturesClient } from 'kucoin-api';
import { network } from '../live.js';
import { check, env, keys, orderId, wireNumber, type Broker } from './shared.js';
import type { Market } from '../types.js';

export function kucoin(market: Market): Broker {
  const auth = {...keys('KUCOIN'), apiPassphrase: env('KUCOIN_API_PASSPHRASE')};
  if (market === 'spot') {
    const c = new SpotClient(auth, network);
    return {
      async submit(p, clientOid) {
        const { data } = await c.submitHFOrder({clientOid, side: p.side, symbol: p.instrument,
          ...(p.execution === 'quote_market' ? {type: 'market', funds: p.notional} :
            {type: 'limit', price: p.price, size: p.quantity, timeInForce: p.orderType === 'market' ? 'IOC' : 'GTC'})});
        return orderId(data.orderId);
      },
      async closed(o) {
        const {data} = await c.getHFOrderDetailsByOrderId({orderId: o.orderId, symbol: o.instrument});
        check(data.id === o.orderId && data.clientOid === o.clientOrderId && data.symbol === o.instrument);
        return data.active === false;
      },
      async cancel(o) { await c.cancelHFOrderSyncByClientOId({clientOid: o.clientOrderId, symbol: o.instrument}); }
    };
  }
  const c = new FuturesClient(auth, network);
  return {
    async submit(p, clientOid) {
      const {data} = await c.submitOrder({clientOid, side: p.side, symbol: p.instrument, type: 'limit', leverage: 1,
        price: p.price, size: wireNumber(p.quantity), timeInForce: p.orderType === 'market' ? 'IOC' : 'GTC'});
      return orderId(data.orderId);
    },
    async closed(o) {
      const {data} = await c.getOrderByOrderId({orderId: o.orderId});
      check(data.id === o.orderId && data.clientOid === o.clientOrderId && data.symbol === o.instrument);
      return data.isActive === false;
    },
    async cancel(o) { await c.cancelOrderById({orderId: o.orderId}); }
  };
}
