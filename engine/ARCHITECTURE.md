# Engine structure (pitter-trade)

[Documentation](../docs/README.md) · [Implementation references](../docs/README.md#implementation-references)

The Rust workspace in `engine/` contains shared types, errors, and a CLI. The [trading proposal](../docs/superpowers/specs/2026-12-25-pitter-trading-engine-design.md) describes planned workflows.

## Crates

This lists only what exists now. When you add a crate, update this table and the layer rules in `ops/check.mjs` together.

| Crate | Role |
| --- | --- |
| `pitter-trade-error` | Shared error type (`TradeError`) |
| `pitter-trade-core` | Types for instruments, candles, amounts, and quantities. Knows no external formats |
| `pitter-trade-cli` | The `pitter-trade` executable. Takes commands and passes them to other crates |

## Layer rules

`ops/check.mjs` checks these with `cargo metadata`. Breaking one makes `pnpm check:engine` fail.

- `error` uses no other crate.
- `core` uses only `error`.
- `venue-*` (exchange and broker connectors) do not use each other. Put what they share in `venue`.
- `script` and `backtest` do not use `venue*`. This keeps backtests away from the real order path.
- `cli` may use anything. Nothing uses `cli`.

## Code rules

- Do not use floating point for amounts and quantities (`clippy::float_arithmetic` is denied). A crate that needs floating point, such as indicators, allows it only in that crate and states the reason.
- Use `unwrap` and `expect` only in tests. Everywhere else, return an error.
- Do not use `unsafe`.
- Do not silently ignore an unknown response. Return an error that says which connector and which request received what, with any secrets removed.
- Write comments in English.
- Before adding an external crate, check its license and record it in `THIRD-PARTY.md`. There are no external crates now.

## Checks

```sh
pnpm check:engine   # format, lint, tests, layer rules
```

Do not share `CARGO_TARGET_DIR` between worktrees. Artifacts from another worktree get mixed in and cause false failures or passes.

### Rust workspaces

Each workspace pins its own compiler and formatting rules. The versions and widths below apply independently to each workspace.

| Rule | Trading engine (`engine`) | Video engine (`packages/video-engine`) |
| --- | --- | --- |
| Edition and resolver | 2021, resolver 2 | 2024, resolver 3 |
| rustfmt width | 110 | 100 |
| Unsafe code | `forbid` | `deny` |
| Checks | Format, Clippy on all targets, tests and crate layer rules | Format, Clippy on all targets, tests and license notices |
| CI | Linux `check`, the full macOS check and scheduled or manual Windows runs | `video-engine` and Windows build checks |
| Dependency audit | Deny warnings | Deny warnings and check expiry dates for exceptions |
| Third-party notices | Record the first external crate in `THIRD-PARTY.md` | Maintain `NOTICE.md` and run `scripts/notices.test.mjs` |

The trading probe has its own Cargo workspace. To check the experiment, run Clippy separately in `spikes/trading-probe/engine` with `--locked -- -D warnings`.
