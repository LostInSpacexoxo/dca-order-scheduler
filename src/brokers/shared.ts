import { D } from '../decimal.js';
import type { OrderPlan } from '../plan.js';

export interface ManagedOrder {
  orderId: string;
  clientOrderId: string;
  instrument: string;
}
export interface Broker {
  submit(plan: OrderPlan, clientOrderId: string): Promise<string>;
  /** Must verify the client tag on the venue's per-order response. */
  closed(order: ManagedOrder): Promise<boolean>;
  cancel(order: ManagedOrder): Promise<void>;
}
export function check(value: unknown): asserts value {
  if (!value) throw new Error('Unconfirmed venue response');
}
export function orderId(value: unknown) {
  check(typeof value === 'string' || Number.isSafeInteger(value));
  const id = String(value);
  check(/^[A-Za-z0-9._:-]{1,128}$/.test(id));
  return id;
}
// Some SDK request models require JSON numbers. Only permit a conversion
// when JSON serialization preserves the exact decimal the planner selected.
export function wireNumber(s: string) {
  const n = Number(s);
  check(Number.isFinite(n) && new D(JSON.stringify(n)).eq(s));
  return n;
}
export function env(name: string) {
  const value = process.env[name];
  if (!value?.trim()) throw new Error(`Missing environment variable ${name}`);
  return value;
}
export function keys(prefix: string) {
  return {apiKey: env(prefix + '_API_KEY'), apiSecret: env(prefix + '_API_SECRET')};
}
