#!/usr/bin/env node
import { parseArgs, type ParseArgsConfig } from 'node:util';
import { planDca, runDcaSchedule, journalStatus } from './index.js';
import type { RunOptions } from './engine.js';

const usage = `dca-order-scheduler plan|run --exchange VENUE --market spot|perp --symbol BASE/QUOTE
  --side buy|sell --quote-amount DECIMAL --interval 15m|1h|1d|MS --runs N
  [--order-type limit|market] [--limit-offset-bps BPS] [--min-price PRICE] [--max-price PRICE]
  [--max-order-notional AMOUNT] [--max-total-notional AMOUNT] [--max-open-orders N]
  [--fixture] [--format table|json]
run also accepts --live --journal PATH --cancel-on-exit --unfilled-timeout-ms MS
dca-order-scheduler status --journal PATH [--format table|json]`;

function args(command: string, argv: string[]) {
  const values = ['format'];
  const flags: string[] = [];
  if (command === 'status') values.push('journal');
  else {
    values.push('exchange','market','symbol','side','quote-amount','interval','runs','order-type','limit-offset-bps',
      'min-price','max-price','max-order-notional','max-total-notional','max-open-orders');
    flags.push('fixture');
    if (command === 'run') {
      values.push('journal','unfilled-timeout-ms');
      flags.push('live','cancel-on-exit');
    }
  }
  const opts: ParseArgsConfig['options'] = {};
  for (const key of values) opts[key] = {type: 'string'};
  for (const key of flags) opts[key] = {type: 'boolean'};
  try {
    const {values: v} = parseArgs({args: argv, options: opts, strict: true, allowNegative: false});
    return v;
  } catch { throw new Error('Invalid command arguments. See --help'); }
}
async function main() {
  const [command, ...argv] = process.argv.slice(2);
  if (command === '--version') { console.log('0.1.0'); return; }
  if (!command || command === '--help' || argv.includes('--help')) { console.log(usage); return; }
  if (!['plan','run','status'].includes(command)) throw new Error('Unknown command. See --help');
  const v = args(command, argv);
  const format = v.format ?? 'table';
  if (!['json','table'].includes(String(format))) throw new Error('Expected table or json');
  const str = (key: string) => v[key] as string | undefined;
  let result;
  if (command === 'status') {
    if (!v.journal) throw new Error('Expected --journal PATH');
    result = journalStatus(String(v.journal));
  } else {
    const options: RunOptions = {
      exchange: v.exchange as RunOptions['exchange'], market: v.market as RunOptions['market'], symbol: str('symbol') ?? '',
      side: v.side as RunOptions['side'], quoteAmount: str('quote-amount') ?? '', interval: str('interval') ?? '',
      runs: Number(v.runs), orderType: v['order-type'] as RunOptions['orderType'], limitOffsetBps: str('limit-offset-bps'),
      minPrice: str('min-price'), maxPrice: str('max-price'), fixture: v.fixture === true,
      maxOrderNotional: str('max-order-notional'), maxTotalNotional: str('max-total-notional'),
      maxOpenOrders: v['max-open-orders'] === undefined ? undefined : Number(v['max-open-orders']),
      journal: str('journal'), cancelOnExit: v['cancel-on-exit'] === true, live: v.live === true,
      unfilledTimeoutMs: v['unfilled-timeout-ms'] === undefined ? undefined : Number(v['unfilled-timeout-ms'])
    };
    result = command === 'plan' ? await planDca(options) : await runDcaSchedule(options);
    if ('capBlockedRuns' in result && (result.capBlockedRuns || result.errors)) process.exitCode = 1;
    if ('status' in result && ['cap_blocked','error'].includes(result.status)) process.exitCode = 1;
  }
  if (format === 'json') console.log(JSON.stringify(result, null, 2));
  else {
    const width = Math.max(...Object.keys(result).map(k => k.length));
    for (const [k,v] of Object.entries(result)) {
      console.log(k.padEnd(width) + '  ' + (Array.isArray(v) ? v.join(', ') || '—' : v ?? '—'));
    }
  }
}
main().catch((e: unknown) => {
  // Filesystem errors can contain arbitrary paths. Print only our own plain errors.
  console.error(e instanceof Error && e.constructor === Error && !('code' in e) ? e.message : 'Scheduler operation failed');
  process.exitCode = 1;
});
