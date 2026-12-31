# Automated screen checks

[Documentation](README.md) · [Build and maintain Pitter](README.md#build-and-maintain-pitter)

The [QA workflow](../.github/workflows/qa.yml) opens important screens of the [static demo](development.md#try-the-static-demo) on each pull request that changes the web UI or a package it renders from. It compares pictures and checks contrast, labels, layout, keyboard focus and runtime errors. The screens and the steps that reach them are in [`screens.ts`](../apps/web/e2e/qa/screens.ts). The checks are in [`packages/qa-engine`](../packages/qa-engine).

## Run it locally

Build and serve the demo from the repository root, after installing dependencies and Playwright Chromium.

```sh
pnpm --filter @pitter/web build:demo
pnpm --filter @pitter/web serve:demo
```

Run the checks in another terminal. Add `-g` and a view name, such as `-g db-connection-1440x900-dark-ko`, to check one view.

```sh
PITTER_DEMO_URL=http://127.0.0.1:4178/pitter/ pnpm --filter @pitter/web exec playwright test --config e2e/qa/qa.config.ts
```

Pictures are compared only on Linux, because fonts are drawn differently elsewhere. Other systems run all other checks, and the end of the output says how many views were not compared. `self-proof.pw.ts` puts real faults into a small page and shows that each one is reported.

## Read a bundle

Each run writes `apps/web/test-results/qa-bundle/`. CI uploads it as the `qa-evidence` artifact, also when the run passes.

| File | Contents |
| --- | --- |
| `manifest.json` | Address, checked-out commit, version and every view. A view marked `failed` could not be judged, and `reason` says why. |
| `findings.json` | Each problem with its view, element, steps, expected and actual result. Known findings are included. |
| `shots/` | A picture of each view. `<view>.diff.png` marks the pixels that changed. |
| `traces/` | Playwright traces of the views that failed. Open one with `playwright show-trace`. |

Text whose background axe cannot determine, such as text over a picture, is not reported.

## Add or update a baseline

Baselines are in `apps/web/e2e/qa/baselines/`. CI never writes them. A view without a baseline fails.

1. Download `qa-evidence` from the failed run and look at the pictures in `qa-bundle/shots/`.
2. If a change is intended, copy `<view>.png` to `baselines/` under the same name. Leave out the `.diff.png` files.
3. Commit the pictures with the change that caused them.

Use pictures from CI only. Pictures from macOS or Windows never match.

## Add or remove a known finding

A new finding fails the run. Fix it if you can. To accept one that needs separate work, open an issue and add an entry to [`known-findings.json`](../apps/web/e2e/qa/known-findings.json). Copy `fingerprint`, `view`, `category`, `rule` and `where` from `findings.json`, and add the issue number as `issue`. The fingerprint covers the four other fields, so they cannot be edited afterwards.

When a listed finding no longer occurs, the run fails and names the entry to remove. Runtime errors and changed pictures should be fixed instead of listed.

## Stress runs

The [stress workflow](../.github/workflows/qa-stress.yml) runs every Sunday at 16:17 UTC and before a release, never on pull requests. It takes about 40 Linux minutes a week. This is an estimate from local times and has not been measured on a hosted runner. The tests are in [`apps/web/e2e/stress/`](../apps/web/e2e/stress).

| Job | What it does |
| --- | --- |
| `monkey` | Clicks, types and switches tabs at random in the demo. The app must keep running, show each tab once, never show an error and a spinner together, and keep drafts and tickets. |
| `network` | Slows, delays, cuts off or fails the files of the demo, and the API and WebSocket of a real server with a fake model. The app must recover without losing a draft. |
| `perf` | Compares loading, tab switches, typing and scrolling with budgets. |

Build the app and the demo first, then run one part or all of it.

```sh
pnpm --filter @pitter/web build:demo
pnpm --filter @pitter/web build
pnpm --filter @pitter/web exec playwright test --config e2e/stress/stress.config.ts --project monkey
```

The projects are `self-proof`, `monkey`, `network` and `perf`. Each random run lasts 60 seconds, or `PITTER_STRESS_SECONDS`. The bundle is in `apps/web/test-results/stress-bundle/` and has the same files [as above](#read-a-bundle).

### Repeat a failure

The last step of a random finding holds everything a replay needs. fast-check has already shortened the sequence, and the path goes straight to the short one.

```sh
PITTER_STRESS_SEED=1020 PITTER_STRESS_PATH=6:3:2:2:4:4:4 pnpm --filter @pitter/web exec playwright test --config e2e/stress/stress.config.ts -g monkey-kept
```

A replay needs the same commit. The two `monkey-gremlins` runs have no path. They use gremlins.js, which has had no release since 2022. The same seed repeats its events only while the screen does not change by itself.

To accept a finding for now, add it to [`known-findings.json`](../apps/web/e2e/stress/known-findings.json) in the same way as [for the screen checks](#add-or-remove-a-known-finding). Random runs do not reach every finding, so a listed one that stays away does not fail the run. Remove it when you fix it.

### Performance budgets

Each number is the median of five runs. For the demo, web-vitals and the browser's own timings run inside the app frame, in a new page, with the processor slowed four times. Lighthouse does not report what paints inside a frame. It measures the built app with sample data outside a frame, and the page around the demo frame, both with its desktop settings.

| What | Local median | Budget |
| --- | --- | --- |
| Demo opens in the frame | LCP 1208 ms (1192–1304), CLS 0.002, longest task 146 ms (143–200), blocked 215 ms (212–264) | 4000 ms, 0.05, 500 ms, 750 ms |
| 40 tab switches | INP 56 ms (56–64), longest task 50 ms (0–51), 0.6% of frames dropped (0.6–1.8), longest frame 33 ms | 200 ms, 200 ms, 10%, 150 ms |
| 135 letters typed | INP 24 ms (24–32), no long task, no frame dropped, longest frame 17 ms | 100 ms, 100 ms, 5%, 100 ms |
| Long answer scrolled | No long task, no frame dropped, longest frame 17 ms | 100 ms, 5%, 100 ms |
| Lighthouse, app outside a frame | LCP 1619 ms (1616–1647), CLS 0.0003, blocked 0 ms | 2500 ms, 0.05, 150 ms |
| Lighthouse, page around the demo | LCP 740 ms, CLS 0.001, blocked 3 ms (0–7) | 1500 ms, 0.05, 150 ms |

The local values are from December 31, 2026 on a shared Windows desktop, with ranges in parentheses. The budgets leave room because the speed of the hosted runner was unknown. Set them again from the first scheduled runs, whose logs show all values. INP needs a click or a key press, so loading and scrolling have none.
