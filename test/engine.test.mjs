import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { RestClient } from 'gateio-api';
import { planDca, runDcaSchedule, journalStatus, cancelManagedOrders } from '../dist/index.js';
import { orders, canceled, previews, reset } from './gate-mock.mjs';

const options = {exchange:'gateio', market:'spot', symbol:'BTC/USDT', side:'buy', quoteAmount:'50', interval:1, runs:1};
function setup(t) {
  reset();
  const dir = mkdtempSync(join(tmpdir(), 'dca-test-'));
  t.after(() => rmSync(dir, {recursive:true, force:true}));
  // Ephemeral markers, never actual venue credentials.
  for (const key of ['GATEIO_API_KEY','GATEIO_API_SECRET']) {
    const old = process.env[key];
    process.env[key] = randomUUID();
    t.after(() => { if (old === undefined) delete process.env[key]; else process.env[key] = old; });
  }
  return {...options, live:true, journal:join(dir,'journal.jsonl')};
}

test('dry-run is the default even with keys, and refreshes the quote each slot', async t => {
  const o = setup(t);
  const r = await runDcaSchedule({...o, live:undefined, runs:2});
  assert.equal(orders.size, 0);
  assert.equal(previews, 2);
  assert.equal(r.totalSubmittedNotional, '0');
  assert.equal(r.completedRuns, 2);
  assert.deepEqual(journalStatus(o.journal), r);
});

test('both inclusive price guards, venue minimums, caps and negative offsets', async () => {
  const o = {...options, fixture:true};
  for (const guards of [{minPrice:'30000.01'}, {maxPrice:'29999.99'}]) {
    const r = await runDcaSchedule({...o, ...guards});
    assert.equal(r.lastEvent,'skipped_price_guard');
    assert.equal(r.remainingBudget,'500');
  }
  assert.equal((await planDca({...o,minPrice:'30000',maxPrice:'30000'})).status,'planned');
  assert.equal((await planDca({...o,limitOffsetBps:'-10'})).price,'30030');
  assert.equal((await planDca({...o,orderType:'market'})).price,'30000.1');
  assert.equal((await planDca({...o,quoteAmount:'0.01'})).status,'error');
  for (const invalid of [{maxOrderNotional:null}, {maxTotalNotional:null}, {maxOpenOrders:null}, {maxOrderNotional:'0'}, {maxTotalNotional:'-1'}, {maxOpenOrders:1.5},
    {runs:0}, {quoteAmount:50}, {interval:'0h'}, {limitOffsetBps:'Infinity'}, {live:'true'}]) {
    await assert.rejects(runDcaSchedule({...o, ...invalid}));
  }
});

test('missing keys and live fixtures refuse to trade', async t => {
  const o = setup(t);
  await assert.rejects(runDcaSchedule({...o, fixture:true}), /current market data/);
  delete process.env.GATEIO_API_KEY;
  await assert.rejects(runDcaSchedule(o), /GATEIO_API_KEY/);
  assert.equal(orders.size,0);
});

test('live per-order, cumulative and simultaneous-open caps', async t => {
  const o = setup(t);
  assert.equal((await runDcaSchedule({...o, journal:undefined,maxOrderNotional:'49'})).capBlockedRuns,1);
  assert.equal(orders.size,0);
  const r = await runDcaSchedule({...o,runs:2});
  assert.equal(r.capBlockedRuns,1);
  assert.equal(r.reason,'Open order cap');
  assert.equal(orders.size,1);
  assert.match([...orders.values()][0].text,/^t-dca-/);
  const total = await runDcaSchedule({...o,journal:undefined,runs:2,maxOpenOrders:2,maxTotalNotional:'60'});
  assert.equal(total.reason,'Total notional cap');
  assert.equal(total.completedRuns,1);
  assert.equal(orders.size,2);
});

test('resume preserves slots, spend and owned cancellations', async t => {
  const o = {...setup(t), runs:3, maxTotalNotional:'100', maxOpenOrders:2};
  const signal = new AbortController();
  const original = RestClient.prototype.submitSpotOrder;
  const mock = t.mock.method(RestClient.prototype, 'submitSpotOrder', async p => {
    const result = await original(p);
    signal.abort();
    return result;
  });
  const first = await runDcaSchedule({...o,signal:signal.signal});
  assert.equal(first.completedRuns,1);
  assert.equal(first.remainingRuns,2);
  assert.deepEqual(canceled,['managed-1']);
  orders.set('unrelated',{id:'unrelated',text:'some-other-schedule',status:'open'});
  mock.mock.restore();
  const resumed = await runDcaSchedule(o);
  assert.equal(resumed.completedRuns,2);
  assert.equal(resumed.capBlockedRuns,1);
  assert.equal(resumed.remainingRuns,0);
  assert.equal(resumed.totalSubmittedNotional,'99.5004');
  assert.deepEqual(await runDcaSchedule(o),resumed);
  await assert.rejects(runDcaSchedule({...o, side:'sell'}), /different schedule/);
  const clean = await cancelManagedOrders({journal:o.journal, live:true});
  assert.equal(clean.openManagedOrderIds.length,0);
  assert.equal(clean.committedNotional,resumed.committedNotional);
  assert.equal(orders.get('unrelated').status,'open');
});

test('an accepted submission with a lost response stays reserved across restart', async t => {
  const o = {...setup(t), runs:2};
  const marker = process.env.GATEIO_API_SECRET;
  t.mock.method(RestClient.prototype, 'submitSpotOrder', async () => { throw new Error(marker); });
  await assert.rejects(runDcaSchedule(o), e => e.message.includes('unconfirmed') && !e.message.includes(marker));
  const raw = readFileSync(o.journal, 'utf8');
  assert(!raw.includes(marker) && !raw.includes(process.env.GATEIO_API_KEY));
  assert.equal(journalStatus(o.journal).unconfirmedClientOrderIds.length,1);
  await assert.rejects(runDcaSchedule(o), /Reconcile/);
  writeFileSync(o.journal,raw.slice(0,-2));
  await assert.rejects(runDcaSchedule(o), /corrupt/);
});

test('cancel requires both tracking and a matching venue client tag', async t => {
  const o = setup(t);
  const r = await runDcaSchedule({...o, journal:undefined});
  orders.get(r.openManagedOrderIds[0]).text = 'someone-else';
  await assert.rejects(cancelManagedOrders(r), /confirm managed/);
  assert.deepEqual(canceled,[]);
  await assert.rejects(cancelManagedOrders({...r}), /managed schedule/);
});

test('unfilled timeout cancels only the managed order and releases its slot', async t => {
  const o = setup(t);
  orders.set('outside',{id:'outside', status:'open'});
  const r = await runDcaSchedule({...o, runs:2, interval:15, unfilledTimeoutMs:2});
  assert.equal(r.completedRuns,2);
  assert.equal(r.openManagedOrderIds.length,0);
  assert.deepEqual(canceled,['managed-2','managed-3']);
});

test('journal writers exclude one another', async t => {
  const o = setup(t);
  let signalStarted, release;
  const started = new Promise(resolve => {signalStarted = resolve;});
  const pending = new Promise(resolve => {release = resolve;});
  const original = RestClient.prototype.submitSpotOrder;
  t.mock.method(RestClient.prototype, 'submitSpotOrder', async p => {
    signalStarted(); await pending; return original(p);
  });
  const first = runDcaSchedule(o);
  await started;
  try { await assert.rejects(runDcaSchedule(o), /lock journal/); }
  finally { release(); }
  assert.equal((await first).completedRuns,1);
});

test('SIGTERM during submission drains the acknowledgement and cancels that order', async t => {
  const o = {...setup(t), runs:2};
  const original = RestClient.prototype.submitSpotOrder;
  t.mock.method(RestClient.prototype, 'submitSpotOrder', async p => {
    process.emit('SIGTERM');
    return original(p);
  });
  const result = await runDcaSchedule(o);
  assert.equal(result.remainingRuns,1);
  assert.equal(result.lastEvent,'canceled');
  assert.deepEqual(canceled,['managed-1']);
});

test('process death releases exclusive ownership and retains the in-flight reservation',
  {skip: process.platform !== 'linux', timeout: 10000}, async t => {
    const {spawn} = await import('node:child_process');
    const {once} = await import('node:events');
    const o = setup(t);
    const child = spawn(process.execPath,['--import','./test/offline.mjs','--import','./test/gate-mock.mjs',
      '--input-type=module','-e',`
      import {RestClient} from 'gateio-api';
      import {runDcaSchedule} from './dist/index.js';
      RestClient.prototype.submitSpotOrder = async () => {
        process.send('submitting');
        await new Promise(() => {});
      };
      await runDcaSchedule(JSON.parse(process.argv[1]));
      `, JSON.stringify(o)], {stdio:['ignore','ignore','inherit','ipc']});
    t.after(() => child.kill('SIGKILL'));
    const exit = once(child,'exit');
    await once(child,'message');
    child.kill('SIGKILL');
    await exit;
    assert.equal(journalStatus(o.journal).committedNotional,'49.7502');
    await assert.rejects(runDcaSchedule(o), /Unconfirmed submission/);
    assert.equal(orders.size,0);
});

test('native quote-funded market buys send their capped quote amount', async t => {
  const o = setup(t);
  const r = await runDcaSchedule({...o,orderType:'market'});
  const [submitted] = orders.values();
  assert.equal(submitted.type,'market');
  assert.equal(submitted.amount,o.quoteAmount);
  assert.equal(submitted.price,undefined);
  assert.equal(r.committedNotional,'50');
});

test('base-sized market requests use a book-edge IOC limit', async t => {
  const o = setup(t);
  await runDcaSchedule({...o,side:'sell',orderType:'market'});
  const [submitted] = orders.values();
  assert.equal(submitted.type,'limit');
  assert.equal(submitted.time_in_force,'ioc');
  assert.equal(submitted.price,'29999.9');
  assert.equal(submitted.amount,'0.00166');
});
