---
name: dev-rust-engines
description: Rules for the two Rust workspaces in Pitter — the trading engine in engine/ (pitter-trade-* crates) and the video engine in packages/video-engine/ (vengine-* crates): toolchains, formatting width, unsafe policy, layer rules, clippy limits, license notices, audit expiry, build and test commands. Use when changing Rust code, Cargo manifests, scenes, rendering, audio or the trading engine.
---
<!-- Generated mirror of .agents/skills/dev-rust-engines/SKILL.md. Edit the canonical file and run node scripts/lint-agent-skills.mjs --write. Do not edit. -->

# Rust engines

The repository has two independent Rust workspaces, plus the Windows helper (`packages/control-windows`, a Cargo project) and a probe under `spikes/trading-probe/engine`. Each workspace pins its own toolchain and formatting. Do not share `CARGO_TARGET_DIR` between worktrees; artifacts from another worktree mix in and cause false failures or passes.

## When to use

- Changing anything under `engine/`, `packages/video-engine/` or `packages/control-windows/`.
- Adding a crate, dependency, scene kind, render or audio feature.
- A `pnpm check:engine` or CI `video-engine` / `windows` job fails.

## The two workspaces (engine/ARCHITECTURE.md)

| Rule | Trading engine (`engine/`) | Video engine (`packages/video-engine/`) |
| --- | --- | --- |
| Crates | `pitter-trade-error`, `-core`, `-cli` (3) | 23: 12 core crates `vengine-{3d,audio,cli,core,encode,error,image,narration,overlay,policy,render,text}` and 11 scene crates under `crates/scenes/`: `vengine-{backdrop,board,chart,cinematic,cuts,document,flow,footage,map,panels,title}` |
| Edition, resolver | 2021, resolver 2 | 2024, resolver 3 |
| rustfmt width | 110 | 100 |
| Unsafe | `forbid` | `deny` |
| Checks | format, clippy all targets, tests, crate layer rules (`ops/check.mjs`) | format, clippy all targets, tests, license notices |
| CI | Linux `check`, full macOS, scheduled/manual Windows | `video-engine` job and Windows build |
| Audit | `cargo-audit --deny warnings` | `--deny warnings` + expiry date on exceptions in `.cargo/audit.toml` |
| Notices | first external crate in `THIRD-PARTY.md` (none today) | `NOTICE.md` + `scripts/notices.test.mjs` |

## Trading engine (engine/)

- Layer rules (`ops/check.mjs` with `cargo metadata`): `error` uses no other crate; `core` uses only `error`; `venue-*` crates never use each other (shared code in `venue`); `script` and `backtest` never use `venue*`; `cli` may use anything and nothing uses `cli`. When adding a crate, update the crate table in `engine/ARCHITECTURE.md` and the layer rules in `ops/check.mjs` together.
- No floating point for amounts or quantities (`clippy::float_arithmetic` denied); indicators allow floats only in their own crate with the reason stated.
- `unwrap` and `expect` only in tests. No `unsafe`. Never silently ignore an unknown response: return an error naming the connector and request with secrets removed. Comments in English.
- Before adding an external crate check its license and record it in `THIRD-PARTY.md`. There are no external crates today.

## Video engine (packages/video-engine/)

- Build: `node packages/video-engine/scripts/build.mjs` → `out/bin/vengine` (Windows same script; cross-build `--windows`). `pnpm check` does **not** build or test this folder; run its checks yourself:
  ```sh
  cd packages/video-engine
  cargo fmt --all --check
  cargo clippy --locked --all-targets --target-dir out/target -- -D warnings
  cargo test --release --locked --target-dir out/target
  ```
- License notices: `node --test packages/video-engine/scripts/notices.test.mjs`; keep `NOTICE.md` and `licenses/` current when a dependency changes.
- `clippy.toml`: `too-many-lines-threshold = 200`, `allow-unwrap-in-tests`, `allow-expect-in-tests`. The workspace also denies `unwrap_used`, `expect_used` and `unsafe_code` (a few FFI sites allow `unsafe_code` with a stated reason). Keep `unwrap`/`expect` in tests only.
- `pnpm lint` checks the ceilings in `scripts/video-engine-limits.json`: files over 500 lines of code and functions excused from `clippy::too_many_lines`. After a reduction run `node scripts/lint-video-engine.mjs --ratchet`. Put a new scene kind or subsystem in its own module file under the crate's `src/`, and split a file before it passes roughly 500 lines instead of growing it.
- FFmpeg decode limits: each audio decode accepts up to 512 MiB of mono 48 kHz float (about 46 minutes) and a five-minute deadline; exceeding either fails instead of trimming. Do not raise these silently.
- `crates/scenes` (`vengine-footage` and the other scene-kind crates) and `vengine-core` are the largest Rust areas; prefer a new module or crate over extending a large file. CI `video-engine` runs fmt, clippy, tests and the notice test on macOS and renders the hello example on Windows; `cargo-audit` checks `.cargo/audit.toml` expiry dates.

## Windows helper

`packages/control-windows` is a separate Cargo project tested on the Windows job: `cargo test --release --locked --manifest-path packages/control-windows/Cargo.toml --target-dir apps/desktop/out/native/windows-target`.

## Forbidden

- Sharing `CARGO_TARGET_DIR` across worktrees; committing `target/` or `out/`.
- `unsafe` in the trading engine; floats for money; `unwrap`/`expect` outside tests.
- A new external crate without a license record (`THIRD-PARTY.md` / `NOTICE.md`).
- A layer violation in `engine/` or relying on `pnpm check` to catch video-engine changes.
- Formatting with a width other than the workspace's `rustfmt.toml`.

## Verify

```sh
pnpm check:engine
node --test packages/video-engine/scripts/notices.test.mjs
node packages/video-engine/scripts/build.mjs
(cd packages/video-engine && cargo fmt --all --check && cargo clippy --locked --all-targets --target-dir out/target -- -D warnings && cargo test --release --locked --target-dir out/target)
```
