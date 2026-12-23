import { RestClient } from 'gateio-api';
import { fixtures } from '../dist/fixtures.js';

// Installed only by offline tests, including CLI child processes.
export const orders = new Map();
export const canceled = [];
export let previews = 0;
export function reset() { orders.clear(); canceled.length = 0; previews = 0; }
RestClient.prototype.getSpotCurrencyPair = async () => fixtures.gateio.spot;
RestClient.prototype.getSpotTicker = async () => {
  previews++;
  return [{highest_bid: '29999.9', lowest_ask: '30000.1'}];
};
RestClient.prototype.submitSpotOrder = async function(params) {
  const id = 'managed-' + (orders.size + 1);
  orders.set(id, {...params, id, status: 'open'});
  return {id};
};
RestClient.prototype.getSpotOrder = async ({order_id}) => orders.get(order_id);
RestClient.prototype.cancelSpotOrder = async ({order_id}) => {
  canceled.push(order_id);
  orders.get(order_id).status = 'cancelled';
  return orders.get(order_id);
};
