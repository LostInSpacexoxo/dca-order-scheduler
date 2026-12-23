import { RestClient } from '@siebly/hyperliquid-api';
import { network } from '../live.js';
import { check, env, orderId, type Broker } from './shared.js';

export function hyperliquid(): Broker {
  const c = new RestClient({privateKey: env('HYPERLIQUID_PRIVATE_KEY'), accountAddress: env('HYPERLIQUID_ACCOUNT_ADDRESS')}, {
    ...network,
    // Limit SDK writes to the two requested actions, including background SDK requests.
    transformRequest: [(body, headers) => {
      if (body.action) check(['order','cancelByCloid'].includes(body.action.type));
      headers.setContentType('application/json');
      return JSON.stringify(body);
    }]
  });
  return {
    async submit(p, clientOrderId) {
      const r = await c.submitLimitOrder({clientOrderId, symbol: p.instrument, side: p.side, size: p.quantity,
        price: p.price, timeInForce: p.orderType === 'market' ? 'Ioc' : 'Gtc'});
      check(r.status === 'ok');
      const [s] = r.response.data.statuses;
      check(s && !('error' in s));
      return orderId('resting' in s ? s.resting.oid : s.filled.oid);
    },
    async closed(o) {
      const r = await c.getOrderStatus({oid: o.clientOrderId});
      check(r.status === 'order' && r.order.order.cloid === o.clientOrderId && orderId(r.order.order.oid) === o.orderId);
      const state = r.order.status;
      return state === 'filled' || state === 'canceled' || state === 'rejected' || /Canceled$|Rejected$/.test(state);
    },
    async cancel(o) {
      const r = await c.cancelOrdersByClientOrderId({cancels: [{asset: o.instrument, cloid: o.clientOrderId}]});
      check(r.status === 'ok' && r.response.data.statuses[0] === 'success');
    }
  };
}
