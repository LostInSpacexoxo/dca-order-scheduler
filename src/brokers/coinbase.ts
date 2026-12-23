import { CBAdvancedTradeClient, CBAdvancedTradeGlobalClient } from 'coinbase-api';
import { network } from '../live.js';
import { check, keys, orderId, wireNumber, type Broker } from './shared.js';
import type { Market } from '../types.js';

export function coinbase(market: Market): Broker {
  const auth = keys('COINBASE');
  if (market === 'spot') {
    const c = new CBAdvancedTradeClient(auth, network);
    return {
      async submit(p, client_order_id) {
        const limit = {base_size: p.quantity, limit_price: p.price};
        const r = await c.submitOrder({product_id: p.instrument, side: p.side === 'buy' ? 'BUY' : 'SELL',
          client_order_id, order_configuration: p.execution === 'quote_market' ?
            {market_market_ioc: {quote_size: p.notional}} : p.orderType === 'market' ? {sor_limit_ioc: limit} : {limit_limit_gtc: limit}});
        check(r.success);
        return orderId(r.success_response?.order_id);
      },
      async closed(o) {
        const {order} = await c.getOrder({order_id: o.orderId});
        check(order.client_order_id === o.clientOrderId && order.product_id === o.instrument && order.order_id === o.orderId);
        return ['FILLED','CANCELLED','EXPIRED','FAILED'].includes(order.status);
      },
      async cancel(o) {
        const {results} = await c.cancelOrders({order_ids: [o.orderId]});
        check(results[0]?.success && results[0].order_id === o.orderId);
      }
    };
  }
  const c = new CBAdvancedTradeGlobalClient(auth, network);
  return {
    async submit(p, label) {
      const params = {instrument_name: p.instrument, type: 'limit' as const, label, contracts: wireNumber(p.quantity),
        price: wireNumber(p.price), time_in_force: p.orderType === 'market' ? 'immediate_or_cancel' as const : 'good_til_cancelled' as const};
      const {order} = p.side === 'buy' ? await c.submitBuy(params) : await c.submitSell(params);
      return orderId(order.order_id);
    },
    async closed(o) {
      const r = await c.getOrderState({order_id: o.orderId});
      check(r.label === o.clientOrderId && r.instrument_name === o.instrument && r.order_id === o.orderId);
      return ['filled','rejected','cancelled'].includes(r.order_state);
    },
    async cancel(o) { await c.cancelOrder({order_id: o.orderId}); }
  };
}
