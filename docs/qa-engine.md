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
