import test from 'node:test';
import assert from 'node:assert/strict';
import { Decimal } from 'decimal.js';
import { planDca, fetchVenueContext } from '../dist/index.js';

const markets = [
  ['gateio','BTC/USDT','BTC_USDT','BTC/USDT','BTC_USDT','0.0001'],
  ['kucoin','BTC/USDT','BTC-USDT','BTC/USDT','XBTUSDTM','0.001'],
  ['coinbase','BTC/USD','BTC-USD','BTC/USDC','BTC_USDC-PERPETUAL','0.0001'],
  ['kraken','BTC/USD','XBTUSD','BTC/USD','PF_XBTUSD','1'],
  ['htx','BTC/USDT','btcusdt','BTC/USDT','BTC-USDT','0.001'],
  ['hyperliquid','UBTC/USDC','@142','BTC/USDC','BTC','1']
];
for (const [exchange, spot, spotId, perp, perpId, multiplier] of markets) {
  for (const [market, symbol, id] of [['spot', spot, spotId], ['perp', perp, perpId]]) {
    test(`${exchange} ${market} resolves the instrument and rounds to its grid`, async () => {
      const o = { exchange, market, symbol, fixture: true, quoteAmount: '50', interval: '1d', runs: 5 };
      const c = await fetchVenueContext(o);
      assert.equal(c.instrument, id);
      assert.equal(c.contractSize, market === 'perp' ? multiplier : '1');
      for (const side of ['buy','sell']) {
        const p = await planDca({...o, side, limitOffsetBps: '0.1234'});
        assert.equal(p.status, 'planned');
        assert.equal(p.intervalMs, 86400000);
        const price = new Decimal(p.price), qty = new Decimal(p.quantity);
        assert(price.mod(c.priceTick ?? '1').isZero());
        assert(qty.mod(c.qtyStep).isZero());
        assert(qty.times(c.contractSize).eq(p.baseQuantity));
        assert(price.times(p.baseQuantity).eq(p.notional));
        assert(new Decimal(p.notional).lte(o.quoteAmount));
        assert(qty.plus(c.qtyStep).times(c.contractSize).times(price).gt(o.quoteAmount));
        assert(side === 'buy' ? price.lt(c.referencePrice) : price.gt(c.referencePrice));
      }
    });
  }
}

test('Coinbase rounds across a Global Derivatives tick tier', async () => {
  const {fixtures} = await import('../dist/fixtures.js');
  const instrument = fixtures.coinbase.perp[0];
  const saved = instrument.tick_size_steps;
  try {
    instrument.tick_size_steps = [{above_price:'30000',tick_size:'5'}];
    const p = await planDca({exchange:'coinbase',market:'perp',symbol:'BTC/USDC',fixture:true,
      side:'sell',quoteAmount:'50',interval:1,runs:1,limitOffsetBps:'0.3'});
    assert.equal(p.price,'30005');
  } finally { instrument.tick_size_steps = saved; }
});
