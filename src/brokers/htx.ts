import { SpotClient, FuturesClient } from '@siebly/htx-api';
import { network } from '../live.js';
import { check, env, keys, orderId, wireNumber, type Broker } from './shared.js';
import type { Market } from '../types.js';

export function htx(market: Market): Broker {
  const auth = keys('HTX');
  if (market === 'spot') {
    const c = new SpotClient(auth, network);
    const account = env('HTX_SPOT_ACCOUNT_ID');
    return {
      async submit(p, tag) {
        const {data} = await c.submitOrder({'account-id': account, 'client-order-id': tag, symbol: p.instrument,
          ...(p.execution === 'quote_market' ? {type: 'buy-market', amount: p.notional} :
            {type: `${p.side}-${p.orderType === 'market' ? 'ioc' : 'limit'}`, amount: p.quantity, price: p.price})});
        return orderId(data);
      },
      async closed(o) {
        const {data} = await c.getOrder({orderId: o.orderId});
        check(data['client-order-id'] === o.clientOrderId && data.symbol === o.instrument && orderId(data.id) === o.orderId);
        return ['filled','partial-canceled','canceled'].includes(data.state);
      },
      async cancel(o) { await c.cancelOrderById({orderId: o.orderId}); }
    };
  }
  const c = new FuturesClient(auth, network);
  return {
    async submit(p, tag) {
      const {data} = await c.submitLinearSwapIsolatedOrder({contract_code: p.instrument, client_order_id: wireNumber(tag),
        direction: p.side, offset: 'open', volume: wireNumber(p.quantity), price: p.price, lever_rate: 1,
        order_price_type: p.orderType === 'market' ? 'ioc' : 'limit'});
      return orderId(data.order_id_str);
    },
    async closed(o) {
      const {data} = await c.getLinearSwapIsolatedOrderInfo({contract_code: o.instrument, order_id: o.orderId});
      const [r] = data;
      check(orderId(r.client_order_id) === o.clientOrderId && r.order_id_str === o.orderId && r.contract_code === o.instrument);
      return [5,6,7].includes(r.status);
    },
    async cancel(o) {
      const {data} = await c.cancelLinearSwapIsolatedOrder({contract_code: o.instrument, order_id: o.orderId});
      check(data.successes === o.orderId);
    }
  };
}
