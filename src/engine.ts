import { setTimeout as sleep } from 'node:timers/promises';
import { D } from './decimal.js';
import { fetchVenueContext } from './context.js';
import { accountBinding, brokerFor, clientTag } from './broker.js';
import type { Broker } from './brokers/shared.js';
import { exclusive, Journal } from './journal.js';
import { positiveInteger, preview, settings } from './plan.js';
import type { DcaOptions } from './types.js';

export interface RunOptions extends DcaOptions {
  live?: boolean;
  journal?: string;
  cancelOnExit?: boolean;
  unfilledTimeoutMs?: number;
  signal?: AbortSignal;
}
export type ScheduleStatus = Journal['summary'];
const memory = new WeakMap<ScheduleStatus, Journal>();

async function refresh(j: Journal, broker: Broker, cancel: boolean, timeout?: number) {
  let failed = false;
  for (const o of j.open.values()) {
    let event: 'closed' | 'canceled';
    try {
      if (await broker.closed(o)) {
        event = 'closed';
      } else {
        if (!cancel && !(timeout && Date.now() - o.submittedAt >= timeout)) continue;
        await broker.cancel(o);
        // An accepted cancel request may still be pending at the matching engine.
        let closed = await broker.closed(o);
        for (const delay of [100, 300, 1000]) {
          if (closed) break;
          await sleep(delay);
          closed = await broker.closed(o);
        }
        if (!closed) throw new Error();
        event = 'canceled';
      }
    } catch {
      j.record({event: 'error', run: o.run, reason: 'Managed order state unconfirmed'});
      failed = true;
      continue;
    }
    j.record({event, run: o.run, orderId: o.orderId});
  }
  if (failed) throw new Error('Could not confirm managed order state. Outstanding reservations retained');
}

export async function cancelManagedOrders(input: {journal: string; live: true} | ScheduleStatus): Promise<ScheduleStatus> {
  const local = memory.get(input as ScheduleStatus);
  const cancel = async (j: Journal) => {
    if (!j.header.live) return j.summary;
    const o = j.header.options;
    if (accountBinding(o) !== j.header.account) throw new Error('Journal account mismatch');
    await refresh(j, await brokerFor(o), true);
    return j.summary;
  };
  if (local) return cancel(local);
  if (!('journal' in input) || input.live !== true || !input.journal) throw new Error('Cancellation requires a managed schedule or live journal');
  return exclusive(input.journal, () => cancel(Journal.load(input.journal)));
}

async function pause(ms: number, signal: AbortSignal) {
  if (ms <= 0 || signal.aborted) return;
  try { await sleep(Math.min(ms, 2147483647), undefined, {signal}); }
  catch (e) { if (!signal.aborted) throw e; }
}

export async function runDcaSchedule(input: RunOptions): Promise<ScheduleStatus> {
  const o = settings(input);
  const {live = false, journal, cancelOnExit = false, unfilledTimeoutMs: timeout, signal} = input;
  if (typeof live !== 'boolean' || typeof cancelOnExit !== 'boolean') throw new Error('Invalid execution flag');
  if (live && o.fixture) throw new Error('Live execution requires current market data');
  if (timeout !== undefined) positiveInteger(timeout, 'unfilledTimeoutMs');
  const broker = live ? await brokerFor(o) : null;

  return exclusive(journal, async () => {
    const j = Journal.start(o, live, live ? accountBinding(o) : null, journal);
    const stop = new AbortController();
    const interrupt = () => stop.abort();
    signal?.addEventListener('abort', interrupt, {once: true});
    if (signal?.aborted) interrupt();
    process.on('SIGINT', interrupt);
    process.on('SIGTERM', interrupt);
    try {
      if (j.pending.size && live) throw new Error('Unconfirmed submission. Reconcile the journal with the venue');
      for (const run of j.pending.keys()) j.record({event: 'dry_run', run});
      // Sleep until the earlier of the next slot and the oldest unfilled order's deadline.
      while (!stop.signal.aborted) {
        const remaining = j.lastRun < o.runs;
        const oldest = j.open.values().next().value;
        const expiry = oldest && timeout ? oldest.submittedAt + timeout : Infinity;
        if (!remaining && expiry === Infinity) break;
        const due = !remaining ? Infinity : j.lastRun ? j.lastTime + o.interval : 0;
        const wait = Math.min(due, expiry) - Date.now();
        if (wait > 0) { await pause(wait, stop.signal); continue; }
        if (broker && j.open.size) await refresh(j, broker, false, timeout);
        if (stop.signal.aborted) break;
        if (!remaining || Date.now() < due) continue;
        const run = j.lastRun + 1;
        let p;
        try { p = preview(o, await fetchVenueContext(o)); }
        catch {
          j.record({event: 'error', run, reason: 'Public market preview failed'});
          throw new Error('Public market preview failed');
        }
        if (stop.signal.aborted) break;
        if (p.status !== 'planned') {
          j.record({event: p.status, run, reason: p.reason ?? undefined, referencePrice: p.referencePrice});
          if (live && p.status === 'cap_blocked') break;
          continue;
        }
        const exhausted = j.committed.plus(p.notional).gt(o.maxTotalNotional);
        if (exhausted || j.open.size >= o.maxOpenOrders) {
          j.record({event: 'cap_blocked', run, reason: exhausted ? 'Total notional cap' : 'Open order cap'});
          if (live && exhausted) break;
          continue;
        }
        const tag = clientTag(o, j.header.seed, run);
        j.record({event: 'planned', run, clientOrderId: tag, instrument: p.instrument, referencePrice: p.referencePrice,
          price: p.price, quantity: p.quantity, baseQuantity: p.baseQuantity, notional: p.notional});
        if (!broker) { j.record({event: 'dry_run', run}); continue; }
        let orderId: string;
        try {
          orderId = await broker.submit(p, tag);
          // Never persist an echoed credential in place of a venue order ID.
          for (const [k,v] of Object.entries(process.env)) {
            if (v && /^(GATEIO|KUCOIN|COINBASE|KRAKEN|HTX|HYPERLIQUID)_/.test(k) && orderId.includes(v)) throw new Error();
          }
        } catch {
          j.record({event: 'error', run, reason: 'Submission unconfirmed'});
          throw new Error('Submission unconfirmed. Reservation retained');
        }
        j.record({event: 'submitted', run, orderId});
      }
    } finally {
      try {
        if (broker && (cancelOnExit || stop.signal.aborted)) await refresh(j, broker, true);
      } finally {
        process.off('SIGINT', interrupt);
        process.off('SIGTERM', interrupt);
        signal?.removeEventListener('abort', interrupt);
      }
    }
    const result = j.summary;
    if (!journal) memory.set(result, j);
    return result;
  });
}
