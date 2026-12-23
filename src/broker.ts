import { createHash } from 'node:crypto';
import type { Settings } from './plan.js';
import type { Broker } from './brokers/shared.js';
import { env } from './brokers/shared.js';

export function rejectTracing() {
  if (['GATETRACE','KUCOINTRACE','CBTRACE','KRAKENTRACE','HTXTRACE','NODE_DEBUG'].some(key => process.env[key])) {
    throw new Error('Disable SDK and Node request tracing before starting');
  }
}
export function clientTag(o: Settings, seed: string, run: number) {
  const hex = createHash('sha256').update(seed + '/' + run).digest('hex');
  const tag = 'dca-' + hex.slice(0, 20);
  switch (o.exchange) {
    case 'gateio': return 't-' + tag;
    case 'coinbase': return 'cbnode' + tag;
    case 'htx': return o.market === 'spot' ? 'AA8568bd0c' + tag : '322' + BigInt('0x' + hex.slice(0, 12)).toString().padStart(15,'0').slice(-12);
    case 'hyperliquid': return '0xdca' + hex.slice(0, 29);
    case 'kraken': return o.market === 'spot' ? tag.slice(0,18) :
      `dca${hex.slice(0,5)}-${hex.slice(5,9)}-4${hex.slice(9,12)}-8${hex.slice(12,15)}-${hex.slice(15,27)}`;
    default: return tag;
  }
}
export async function brokerFor(o: Settings): Promise<Broker> {
  rejectTracing();
  try {
    switch (o.exchange) {
      case 'gateio': return (await import('./brokers/gateio.js')).gateio(o.market);
      case 'kucoin': return (await import('./brokers/kucoin.js')).kucoin(o.market);
      case 'coinbase': return (await import('./brokers/coinbase.js')).coinbase(o.market);
      case 'kraken': return (await import('./brokers/kraken.js')).kraken(o.market);
      case 'htx': return (await import('./brokers/htx.js')).htx(o.market);
      case 'hyperliquid': return (await import('./brokers/hyperliquid.js')).hyperliquid();
    }
  } catch (e) {
    if (e instanceof Error && /^Missing environment variable [A-Z_]+$/.test(e.message)) throw e;
    throw new Error('Unable to initialize authenticated venue client');
  }
}
export function accountBinding(o: Settings) {
  const prefix = o.exchange === 'kraken' && o.market === 'perp' ? 'KRAKEN_DERIVATIVES' : o.exchange.toUpperCase();
  const identity = o.exchange === 'hyperliquid' ? env('HYPERLIQUID_ACCOUNT_ADDRESS') : env(prefix + '_API_KEY');
  return createHash('sha256').update(JSON.stringify([identity, o.exchange === 'htx' && o.market === 'spot' ? env('HTX_SPOT_ACCOUNT_ID') : null])).digest('hex');
}
