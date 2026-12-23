import { SpotClient, DerivativesClient } from '@siebly/kraken-api';
import { network } from '../live.js';
import { check, keys, orderId, wireNumber, type Broker } from './shared.js';
import type { Market } from '../types.js';

export function kraken(market: Market): Broker {
  if (market === 'spot') {
    const c = new SpotClient(keys('KRAKEN'), network);
    return {
      async submit(p, cl_ord_id) {
        const {result} = await c.submitOrder({cl_ord_id, pair: p.instrument, type: p.side, ...(p.execution === 'quote_market' ?
            {ordertype: 'market', oflags: 'viqc', volume: p.notional} :
            {ordertype: 'limit', volume: p.quantity, price: p.price, timeinforce: p.orderType === 'market' ? 'IOC' : 'GTC'})});
        check(result.txid.length === 1);
        return orderId(result.txid[0]);
      },
      async closed(o) {
        const {result} = await c.getOrders({txid: o.orderId});
        const r = result[o.orderId];
        check(r?.cl_ord_id === o.clientOrderId);
        return ['closed','canceled','expired'].includes(r.status);
      },
      async cancel(o) { await c.cancelOrder({txid: o.orderId}); }
    };
  }
  const c = new DerivativesClient(keys('KRAKEN_DERIVATIVES'), network);
  return {
    async submit(p, cliOrdId) {
      const {sendStatus} = await c.submitOrder({cliOrdId, symbol: p.instrument, side: p.side,
        orderType: p.orderType === 'market' ? 'ioc' : 'lmt', limitPrice: wireNumber(p.price), size: wireNumber(p.quantity)});
      check(['placed','filled','partiallyFilled','cancelled'].includes(sendStatus.status));
      return orderId(sendStatus.order_id);
    },
    async closed(o) {
      const {orders} = await c.getOrderStatus({orderIds: [o.orderId]});
      const [r] = orders;
      check(r?.order.cliOrdId === o.clientOrderId && r.order.orderId === o.orderId);
      return ['FULLY_EXECUTED','CANCELLED','REJECTED'].includes(r.status);
    },
    async cancel(o) { await c.cancelOrder({order_id: o.orderId}); }
  };
}
