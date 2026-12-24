# dca-order-scheduler

```sh
npm install dca-order-scheduler
# or run without installing:
npx dca-order-scheduler --help
# or install from GitHub:
npm install github:LostInSpacexoxo/dca-order-scheduler
```

Schedule a fixed quote amount at recurring intervals on six crypto exchanges. Preview a spot or linear perpetual order, inspect the rounded size and reserve a budget across restarts. The CLI and ESM library require Node.js 22 or later. Every run starts in dry-run mode unless you explicitly enable live placement.

## Preview a schedule

This offline example budgets 50 USDT per run. At the fixture midpoint of 30,000 USDT, the default 10-basis-point offset produces a buy limit of 29,970. Rounding down to Gate's lot step leaves 0.2498 USDT unused per order.

```sh
npx dca-order-scheduler plan --exchange gateio --market spot --symbol BTC/USDT --side buy --quote-amount 50 --runs 5 --interval 1h --fixture --format table
```

```text
exchange           gateio
market             spot
symbol             BTC/USDT
instrument         BTC_USDT
side               buy
orderType          limit
execution          limit_gtc
referencePrice     30000
price              29970
quantity           0.00166
baseQuantity       0.00166
notional           49.7502
runs               5
intervalMs         3600000
status             planned
reason             —
budgetedRuns       5
projectedNotional  248.751
```

Omit `--fixture` for current public prices and instrument rules. Previewing requires no credentials. `budgetedRuns` and `projectedNotional` assume the snapshot holds for every slot and each preceding order clears. The runner fetches fresh rules and prices at each slot.

## Run and inspect the journal

Start with a new journal for this example. The first run starts immediately and the second follows one millisecond later.

```sh
npx dca-order-scheduler run --exchange gateio --market spot --symbol BTC/USDT --side buy --quote-amount 50 --runs 2 --interval 1ms --fixture --journal ./dca.jsonl --format json
```

```text
{
  "mode": "dry_run",
  "completedRuns": 2,
  "skippedRuns": 0,
  "capBlockedRuns": 0,
  "errors": 0,
  "remainingRuns": 0,
  "totalPlannedNotional": "99.5004",
  "totalSubmittedNotional": "0",
  "committedNotional": "99.5004",
  "remainingBudget": "400.4996",
  "plannedAverageEntry": "29970",
  "openManagedOrderIds": [],
  "unconfirmedClientOrderIds": [],
  "lastEvent": "dry_run",
  "reason": null
}
```

```sh
npx dca-order-scheduler status --journal ./dca.jsonl --format table
```

```text
mode                       dry_run
completedRuns              2
skippedRuns                0
capBlockedRuns             0
errors                     0
remainingRuns              0
totalPlannedNotional       99.5004
totalSubmittedNotional     0
committedNotional          99.5004
remainingBudget            400.4996
plannedAverageEntry        29970
openManagedOrderIds        —
unconfirmedClientOrderIds  —
lastEvent                  dry_run
reason                     —
```

Repeat the same run command to resume. A completed schedule returns its summary immediately. `status` reads the last recorded state without contacting the exchange.

## Prices, sizes and order types

- `symbol` uses `BASE/QUOTE`. `quoteAmount` always uses quote units. On spot, quantity is in base units. On perps, quantity is in venue contracts and `baseQuantity = quantity × contractSize`.
- `interval` accepts positive integer milliseconds or a duration such as `15m`, `1h` or `1d`. `runs` counts scheduled opportunities, including price-guard skips. A restart can execute one overdue slot immediately. Subsequent slots observe the interval.
- The reference price is the best bid/ask midpoint. A positive `limitOffsetBps` discounts buys and marks up sells. A negative offset moves toward the other side (for example, `--limit-offset-bps=-10`). Buy limits round down and sell limits round up. Apply `--min-price` and `--max-price` to skip midpoints outside the inclusive bounds.
- `--order-type limit` places a good-till-canceled order. `--order-type market` uses a quote-funded market order for spot buys on Gate, KuCoin, Coinbase, Kraken and HTX. The venue receives the rounded quote funds and the preview shows the estimated base size.
- For spot sells, perps and Hyperliquid spot buys, market mode uses a marketable immediate-or-cancel limit at the observed book edge. The order can fill partially or expire if liquidity moves. The plan's `execution` field identifies the wire behavior.
- decimal.js handles price, tick, step, multiplier, notional, budgets and average-entry calculations. Financial inputs are decimal strings in the library. `plannedAverageEntry` is the weighted preview price across reserved runs. Execution prices, commissions, funding and realized P&L require venue fill data.

## Live execution and safety caps

Live placement requires `run --live` or `runDcaSchedule({ ...options, live: true })`, current market data and the environment variables for the selected venue. Dry-run with public data first by omitting both `--live` and `--fixture`.

| Flag | Default | Enforcement |
| --- | ---: | --- |
| `--max-order-notional` | `100` | Maximum requested quote amount per order |
| `--max-total-notional` | `500` | Maximum sum of reserved order notionals in this schedule, including its journal history |
| `--max-open-orders` | `1` | Maximum simultaneously outstanding managed orders in this schedule |

The scheduler checks caps and venue minima before submission. A guard skip consumes a slot with zero spend. A live notional-cap block ends the invocation. An open-order cap block skips the slot. The CLI exits with a nonzero status for a blocked or errored run. The notional caps cover submitted exposure, excluding fees, funding and changes in proceeds from price improvement. Perp orders can increase exposure in the selected direction. HTX uses isolated open orders at 1× and KuCoin sends 1× leverage.

With `--journal ./dca.jsonl`, the scheduler flushes each intent to disk before calling the exchange. Dry-run reservations consume simulated budget. Live reservations persist for the full submitted amount, including after a partial fill or cancellation. A lost acknowledgement leaves its client ID under `unconfirmedClientOrderIds` and halts live resumption. Reconcile that ID and exposure with venue history before starting another schedule. A corrupt journal fails closed.

Use one private local journal per schedule, on one host. It binds the schedule settings, mode and account identifier. Linux and Windows release the writer lock on process exit. On other platforms an abrupt termination can leave a `.lock` file beside the journal. Confirm its writer has exited before removing that lock. Separate journals and in-memory schedules have separate budgets.

`--cancel-on-exit` cancels outstanding managed orders on normal exit. SIGINT, SIGTERM and `--unfilled-timeout-ms 15000` also trigger targeted cleanup. The scheduler checks the venue client tag and order identity, requests one cancellation at a time, and retains the open slot until it confirms closure. Keep the process running for timeout handling. Store credentials in the environment. The scheduler omits SDK error bodies from output and journals, rejects request tracing and includes no telemetry or postinstall script.

## Exchanges and credentials

This package uses the Siebly TypeScript SDKs because they are easy to use. They provide typed request/response models, request signing and WebSocket reconnects. The scheduler uses their REST clients.

| Exchange | Spot / linear perp fixture symbols | Live environment variables | SDK |
| --- | --- | --- | --- |
| Gate (`gateio`) | BTC/USDT · BTC/USDT | `GATEIO_API_KEY`, `GATEIO_API_SECRET` | [npm](https://www.npmjs.com/package/gateio-api) · [GitHub](https://github.com/sieblyio/gateio-api) |
| KuCoin | BTC/USDT · BTC/USDT | `KUCOIN_API_KEY`, `KUCOIN_API_SECRET`, `KUCOIN_API_PASSPHRASE` | [npm](https://www.npmjs.com/package/kucoin-api) · [GitHub](https://github.com/sieblyio/kucoin-api) |
| Coinbase Advanced Trade / Global Derivatives | BTC/USD · BTC/USDC | `COINBASE_API_KEY` (CDP key name), `COINBASE_API_SECRET` (private key) | [npm](https://www.npmjs.com/package/coinbase-api) · [GitHub](https://github.com/sieblyio/coinbase-api) |
| Kraken / Kraken Derivatives | BTC/USD · BTC/USD | Spot uses `KRAKEN_API_KEY`, `KRAKEN_API_SECRET`. Perps use `KRAKEN_DERIVATIVES_API_KEY`, `KRAKEN_DERIVATIVES_API_SECRET`. | [npm](https://www.npmjs.com/package/@siebly/kraken-api) · [GitHub](https://github.com/sieblyio/kraken-api) |
| HTX | BTC/USDT · BTC/USDT | `HTX_API_KEY`, `HTX_API_SECRET`, plus `HTX_SPOT_ACCOUNT_ID` for spot | [npm](https://www.npmjs.com/package/@siebly/htx-api) · [GitHub](https://github.com/sieblyio/htx-api) |
| Hyperliquid | UBTC/USDC · BTC/USDC | `HYPERLIQUID_PRIVATE_KEY` (API wallet), `HYPERLIQUID_ACCOUNT_ADDRESS` (trading account) | [npm](https://www.npmjs.com/package/@siebly/hyperliquid-api) · [GitHub](https://github.com/sieblyio/hyperliquid-api) |

Use lowercase exchange names in CLI commands. Hyperliquid spot uses native token pairs such as `UBTC/USDC`. Its main perp market uses `BASE/USDC`. The table lists the deterministic fixtures. Public lookup also accepts other supported active instruments.

## ESM library

```js
import {
  fetchVenueContext, planDca, runDcaSchedule, journalStatus
} from 'dca-order-scheduler';

const market = { exchange: 'kucoin', market: 'perp', symbol: 'BTC/USDT', fixture: true };
const options = { ...market, side: 'buy', quoteAmount: '50', interval: '1h', runs: 1 };

const context = await fetchVenueContext(market);
const plan = await planDca(options);
console.log(context.instrument, plan.quantity, plan.baseQuantity);

const journal = './kucoin-preview.jsonl';
await runDcaSchedule({ ...options, journal });
console.log(journalStatus(journal).remainingBudget);
```

For a live journal, call `await cancelManagedOrders({ journal, live: true })` with that account's environment variables. For an in-memory live schedule, pass the result object from `runDcaSchedule` to `cancelManagedOrders`. A run can also take an `AbortSignal` for graceful interruption.

## Verification

```sh
npm ci
npm run typecheck
npm run build
npm test
npm run verify:package
```

The test suite blocks outbound connections. Package verification installs the packed tarball and current local Git commit in temporary directories, using a populated npm cache in offline mode. It exercises the installed CLI and ESM exports for both.

Run `npm run test:live` separately to check current public prices, rules and previews for all 12 markets without credentials.

MIT licensed. The instrument normalization and fixture data adapt the MIT-licensed [order-rounding-helper](https://github.com/LostInSpacexoxo/order-rounding-helper).
