# DCA order scheduler v0.1.0

## Goal

Provide a dry-run-first ESM library and CLI for fixed quote budgets on Gate, KuCoin, Coinbase, Kraken, HTX and Hyperliquid spot and linear perpetual markets.

## Decisions

- Normalize SDK public market responses through the same parser in fixture and network mode. Use decimal.js for financial calculations and decimal strings at API boundaries.
- Use passive side-aware limit rounding and size down in venue units. Refuse execution when venue constraints or hard budget bounds cannot be guaranteed.
- Record an intent before submission. Count outstanding or ambiguous submissions conservatively across restarts. Serialize journal writers and bind journals to their schedule. Only cancel individually identified orders.
- Keep authenticated SDK construction behind explicit live authorization. Omit sensitive SDK errors from public output.

## Acceptance criteria

All twelve markets support public previews and deterministic offline fixtures. The CLI supports plan, run and status. Caps, price guards, resumability, managed-order cancellation and default dry-run apply through the public entry points. Package metadata, MIT license and documented examples support GitHub installation.

## Test plan

Exercise normalization, execution safeguards, failure recovery, CLI and journal behavior without outbound connections. Run typecheck, build, offline tests and offline tarball and git install smoke tests. Supply a separate user-run keyless live check.
