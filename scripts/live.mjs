// Explicit, keyless, read-only smoke check. No authenticated client is constructed.
import { exchanges, fetchVenueContext, planDca } from '../dist/index.js';
const symbols = {
  gateio: ['BTC/USDT','BTC/USDT'], kucoin: ['BTC/USDT','BTC/USDT'],
  coinbase: ['BTC/USD','BTC/USDC'], kraken: ['BTC/USD','BTC/USD'],
  htx: ['BTC/USDT','BTC/USDT'], hyperliquid: ['UBTC/USDC','BTC/USDC']
};
for (const exchange of exchanges) {
  for (const [i, market] of ['spot','perp'].entries()) {
    const query = {exchange, market, symbol: symbols[exchange][i]};
    try {
      const context = await fetchVenueContext(query);
      const plan = await planDca({...query, side:'buy', quoteAmount:'1000', runs:1, interval:'1h',
        maxOrderNotional:'1000', maxTotalNotional:'1000'});
      console.log(JSON.stringify({context,plan}));
      if (plan.status !== 'planned') process.exitCode = 1;
    } catch (e) {
      console.error(exchange, market, query.symbol, e.message);
      process.exitCode = 1;
    }
  }
}
