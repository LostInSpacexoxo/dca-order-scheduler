import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { planDca } from '../dist/index.js';
import { brokerFor, clientTag } from '../dist/broker.js';
import { settings } from '../dist/plan.js';

// Exercise the same typed payload constructors used for live orders, stopping at
// the installed SDK method boundary. Check the native tag, size units and price.
const matrix = [
  ['gateio','spot','BTC/USDT','gateio-api','RestClient','submitSpotOrder',{id:'1'},'text','amount','price'],
  ['gateio','perp','BTC/USDT','gateio-api','RestClient','submitFuturesOrder',{id:1},'text','size','price'],
  ['kucoin','spot','BTC/USDT','kucoin-api','SpotClient','submitHFOrder',{data:{orderId:'1'}},'clientOid','size','price'],
  ['kucoin','perp','BTC/USDT','kucoin-api','FuturesClient','submitOrder',{data:{orderId:'1'}},'clientOid','size','price'],
  ['coinbase','spot','BTC/USD','coinbase-api','CBAdvancedTradeClient','submitOrder',
    {success:true,success_response:{order_id:'1'}},'client_order_id','order_configuration.limit_limit_gtc.base_size','order_configuration.limit_limit_gtc.limit_price'],
  ['coinbase','perp','BTC/USDC','coinbase-api','CBAdvancedTradeGlobalClient','submitSell',
    {order:{order_id:'1'}},'label','contracts','price'],
  ['kraken','spot','BTC/USD','@siebly/kraken-api','SpotClient','submitOrder',{result:{txid:['1']}},'cl_ord_id','volume','price'],
  ['kraken','perp','BTC/USD','@siebly/kraken-api','DerivativesClient','submitOrder',
    {sendStatus:{status:'placed',order_id:'1'}},'cliOrdId','size','limitPrice'],
  ['htx','spot','BTC/USDT','@siebly/htx-api','SpotClient','submitOrder',{data:'1'},'client-order-id','amount','price'],
  ['htx','perp','BTC/USDT','@siebly/htx-api','FuturesClient','submitLinearSwapIsolatedOrder',
    {data:{order_id_str:'1'}},'client_order_id','volume','price'],
  ...[['spot','UBTC/USDC'],['perp','BTC/USDC']].map(([market,symbol]) =>
    ['hyperliquid',market,symbol,'@siebly/hyperliquid-api','RestClient','submitLimitOrder',
      {status:'ok',response:{data:{statuses:[{resting:{oid:1}}]}}},'clientOrderId','size','price'])
];
for (const [exchange,market,symbol,pkg,client,method,response,tagField,qtyField,priceField] of matrix) {
  test(`${exchange} ${market} sell uses the venue order units and tag`, async t => {
    const prefix = exchange === 'kraken' && market === 'perp' ? 'KRAKEN_DERIVATIVES' : exchange.toUpperCase();
    const env = exchange === 'hyperliquid' ?
      {HYPERLIQUID_PRIVATE_KEY:'0x' + randomBytes(32).toString('hex'), HYPERLIQUID_ACCOUNT_ADDRESS:'0x' + randomBytes(20).toString('hex')} :
      {[`${prefix}_API_KEY`]:randomUUID(), [`${prefix}_API_SECRET`]:randomUUID()};
    if (exchange === 'htx') env.HTX_SPOT_ACCOUNT_ID = '123';
    if (exchange === 'kucoin') env.KUCOIN_API_PASSPHRASE = randomUUID();
    for (const [k,v] of Object.entries(env)) {
      const prior = process.env[k];
      process.env[k] = v;
      t.after(() => { if (prior === undefined) delete process.env[k]; else process.env[k] = prior; });
    }
    const sdk = await import(pkg);
    let params;
    t.mock.method(sdk[client].prototype, method, async req => { params = req; return response; });
    const o = settings({exchange,market,symbol,side:'sell',quoteAmount:'50',interval:1,runs:1});
    const p = await planDca({...o,fixture:true});
    const tag = clientTag(o,randomUUID(),1);
    const broker = await brokerFor(o);
    assert.equal(await broker.submit(p,tag),'1');
    const field = path => String(path.split('.').reduce((value,k) => value[k], params));
    assert.equal(field(tagField),tag);
    assert.equal(field(qtyField),(exchange === 'gateio' && market === 'perp' ? '-' : '') + p.quantity);
    assert.equal(field(priceField),p.price);
  });
}
