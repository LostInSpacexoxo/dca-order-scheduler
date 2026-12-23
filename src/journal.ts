import { closeSync, existsSync, fsyncSync, openSync, realpathSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { createServer } from 'node:net';
import { basename, dirname, join } from 'node:path';
import { D } from './decimal.js';
import { clientTag } from './broker.js';
import { settings, type Settings } from './plan.js';
import type { ManagedOrder } from './brokers/shared.js';

export interface Header {
  version: 1;
  event: 'schedule';
  seed: string;
  live: boolean;
  account: string | null;
  options: Settings;
}
type EventName = 'planned' | 'skipped_price_guard' | 'dry_run' | 'submitted' | 'canceled' | 'closed' | 'cap_blocked' | 'error';
export interface RunEvent {
  event: EventName;
  run: number;
  time: number;
  notional?: string;
  baseQuantity?: string;
  price?: string;
  quantity?: string;
  referencePrice?: string;
  instrument?: string;
  clientOrderId?: string;
  orderId?: string;
  reason?: string;
}
interface Entry extends ManagedOrder {
  run: number;
  submittedAt: number;
}

function valid(condition: unknown): asserts condition {
  if (!condition) throw new Error('Invalid or inconsistent journal');
}

export class Journal {
  readonly open = new Map<number, Entry>();
  readonly pending = new Map<number, RunEvent>();
  lastRun = 0;
  lastTime = 0;
  completed = 0;
  skipped = 0;
  blocked = 0;
  errors = 0;
  planned = new D(0);
  submitted = new D(0);
  committed = new D(0);
  base = new D(0);
  lastEvent: EventName | null = null;
  lastReason: string | null = null;
  constructor(readonly header: Header, private path?: string) {}

  private apply(r: RunEvent) {
    valid(r && Number.isSafeInteger(r.time) && r.time >= 0);
    valid(Number.isSafeInteger(r.run) && r.run >= 1 && r.run <= this.header.options.runs);
    if (r.event === 'error') this.errors++;
    if (r.event === 'cap_blocked') this.blocked++;
    const intent = this.pending.get(r.run);
    if (r.event === 'submitted' || r.event === 'dry_run') {
      valid(intent && this.header.live === (r.event === 'submitted'));
      if (r.event === 'submitted') {
        valid(typeof r.orderId === 'string' && /^[a-zA-Z0-9._:-]{1,128}$/.test(r.orderId));
        this.open.set(r.run, {run: r.run, orderId: r.orderId, clientOrderId: intent.clientOrderId!,
          instrument: intent.instrument!, submittedAt: r.time});
        this.submitted = this.submitted.plus(intent.notional!);
      }
      this.completed++;
      this.pending.delete(r.run);
    } else if (r.event === 'closed' || r.event === 'canceled') {
      valid(this.open.get(r.run)?.orderId === r.orderId && this.open.delete(r.run));
    } else if (r.event === 'error' && (intent || this.open.has(r.run))) {
      // The venue may have accepted the order. Retain its slot and reservation.
    } else {
      valid(r.run === this.lastRun + 1);
      this.lastRun = r.run;
      this.lastTime = r.time;
      if (r.event === 'planned') {
        valid(r.clientOrderId === clientTag(this.header.options, this.header.seed, r.run));
        valid(typeof r.instrument === 'string' && /^[a-zA-Z0-9@._:/-]+$/.test(r.instrument));
        for (const value of [r.notional, r.baseQuantity]) {
          valid(typeof value === 'string' && value.length < 512 && /^\d+(\.\d+)?$/.test(value) && new D(value).gt(0));
        }
        this.pending.set(r.run, r);
        this.planned = this.planned.plus(r.notional!);
        this.base = this.base.plus(r.baseQuantity!);
        this.committed = this.committed.plus(r.notional!);
        valid(this.committed.lte(this.header.options.maxTotalNotional) && new D(r.notional!).lte(this.header.options.maxOrderNotional));
      } else {
        valid(['skipped_price_guard','cap_blocked','error'].includes(r.event));
        this.skipped++;
      }
    }
    this.lastEvent = r.event;
    this.lastReason = r.reason ?? null;
  }
  record(event: Omit<RunEvent, 'time'>) {
    const r = {...event, time: Date.now()};
    this.apply(r);
    if (this.path) append(this.path, {...r, cumulativeNotional: this.committed.toFixed()});
  }
  get summary() {
    return {
      mode: this.header.live ? 'live' : 'dry_run',
      completedRuns: this.completed, skippedRuns: this.skipped, capBlockedRuns: this.blocked, errors: this.errors, remainingRuns: this.header.options.runs - this.lastRun,
      totalPlannedNotional: this.planned.toFixed(), totalSubmittedNotional: this.submitted.toFixed(),
      committedNotional: this.committed.toFixed(), remainingBudget: new D(this.header.options.maxTotalNotional).minus(this.committed).toFixed(),
      plannedAverageEntry: this.base.isZero() ? null : this.planned.div(this.base).toSignificantDigits(32).toFixed(),
      openManagedOrderIds: [...this.open.values()].map(o => o.orderId),
      unconfirmedClientOrderIds: [...this.pending.values()].map(r => r.clientOrderId!),
      lastEvent: this.lastEvent, reason: this.lastReason
    };
  }
  static load(path: string) {
    try {
      const raw = readFileSync(path, 'utf8');
      valid(raw.endsWith('\n'));
      const [first, ...lines] = raw.slice(0,-1).split('\n');
      const h: Header = JSON.parse(first);
      valid(h.version === 1 && h.event === 'schedule' && /^[0-9a-f-]{36}$/.test(h.seed));
      valid(typeof h.live === 'boolean' && (h.live ? /^[0-9a-f]{64}$/.test(h.account ?? '') : h.account === null));
      const journal = new Journal({...h, options: settings(h.options)}, path);
      for (const line of lines) {
        const r = JSON.parse(line);
        journal.apply(r);
        valid(journal.committed.eq(r.cumulativeNotional));
      }
      return journal;
    } catch { throw new Error('Missing, corrupt or inconsistent journal'); }
  }
  static start(options: Settings, live: boolean, account: string | null, path?: string) {
    if (path && existsSync(path)) {
      const j = Journal.load(path);
      if (JSON.stringify(j.header.options) !== JSON.stringify(options) || j.header.live !== live || j.header.account !== account) {
        throw new Error('Journal belongs to different schedule settings, mode or account');
      }
      return j;
    }
    const header: Header = {version: 1, event: 'schedule', seed: randomUUID(), options, live, account};
    if (path) {
      append(path, header, 'wx');
      if (process.platform !== 'win32') {
        const parent = openSync(dirname(path), 'r');
        try { fsyncSync(parent); } finally { closeSync(parent); }
      }
    }
    return new Journal(header, path);
  }
}
function append(path: string, record: object, flags = 'a') {
  const fd = openSync(path, flags, 0o600);
  try {
    writeFileSync(fd, JSON.stringify(record) + '\n');
    fsyncSync(fd);
  } finally { closeSync(fd); }
}
export async function exclusive<T>(path: string | undefined, fn: () => Promise<T>) {
  if (path === undefined) return fn();
  if (typeof path !== 'string' || !path.trim()) throw new Error('Expected journal path');
  const canonical = existsSync(path) ? realpathSync(path) : join(realpathSync(dirname(path)), basename(path));
  if (process.platform === 'linux' || process.platform === 'win32') {
    // Abstract Unix socket / named pipe: the kernel releases ownership on process death.
    const name = 'dca-journal-' + createHash('sha256').update(canonical).digest('hex');
    const address = process.platform === 'linux' ? '\0' + name : '\\\\.\\pipe\\' + name;
    const server = createServer(socket => socket.destroy());
    await new Promise<void>((resolve, reject) => {
      server.once('error', () => reject(new Error('Cannot lock journal. Check its active writer')));
      server.listen(address, resolve);
    });
    try { return await fn(); }
    finally { await new Promise<void>(resolve => server.close(() => resolve())); }
  }
  const lock = canonical + '.lock';
  try { writeFileSync(lock, String(process.pid) + '\n', {flag: 'wx', mode: 0o600}); }
  catch { throw new Error('Cannot lock journal. Check its directory or active writer'); }
  try { return await fn(); } finally { unlinkSync(lock); }
}
export function journalStatus(path: string) { return Journal.load(path).summary; }
