# CI operations and run measurements

[Documentation](README.md) · [Build and maintain Pitter](README.md#build-and-maintain-pitter)

Use the [workflow](../.github/workflows/ci.yml) for current jobs and the [development guide](development.md#run-checks) to run checks locally. The measurements below describe individual runs.

## When each job runs

| Event | Jobs |
| --- | --- |
| Push to main | `secrets`, `cargo-audit`, `check` and `smoke` on Linux |
| Pull request with only unguarded documentation | `changes` only. The four Linux jobs report skipped, including the required `smoke` check. |
| Other pull requests | `changes`, `secrets`, `check` and `smoke`. Rust changes also run `cargo-audit` and the engine steps in `check`. Changes that affect the desktop app also run `desktop` on macOS. |
| Pull request that changes the web UI or a package it renders from | `demo` in [qa.yml](../.github/workflows/qa.yml) on Linux, described in [automated screen checks](qa-engine.md) |
| Monday, Wednesday and Friday at 15:41 UTC, or by hand | All `ci.yml` jobs above, plus `mac`, `video-engine` and `windows` |
| Pull request that changes the background app bundles, each release, or by hand | `pack` and `install` in [background-app.yml](../.github/workflows/background-app.yml), described in [background app bundles](desktop-release.md#background-app-bundles) |
| Sunday at 16:17 UTC, or by hand | `monkey`, `network` and `perf` in [qa-stress.yml](../.github/workflows/qa-stress.yml) on Linux, described in [stress runs](qa-engine.md#stress-runs) |

A new push to main cancels earlier push runs on main. Each PR also keeps only its latest run. Scheduled and manual runs are independent. Before publishing a [mobile update](../apps/mobile/UPDATES.md), wait for push CI to pass on the release commit. If that run was cancelled, choose a reviewed main commit with successful push CI. A scheduled or manual run cannot qualify a mobile update.

Private repositories pay for each runner minute, and macOS costs about ten times as much as Linux. This repository is public, so its standard runners are free. The desktop tests open Electron windows, so they run only on macOS, in the `desktop` and `mac` jobs. Other macOS problems and any Windows problem can still reach main and stay unnoticed until the next scheduled run, up to three days later.

The pre-commit hook skips the desktop tests that open windows, which took 693 of 698 seconds in [the scheduled run of January 1, 2027](https://github.com/inho-team/pitter/actions/runs/53204815201). The `desktop` job is then the only run of those tests before a merge. It is not a required check yet. Read its result for the latest commit before merging, and do not merge a pull request whose `desktop` job failed or was cancelled without an explanation in the pull request.

Start a full run on a branch that changes the desktop app, native code, the video engine or an installer:

```bash
gh workflow run ci.yml --ref BRANCH
```

Do the same with `--ref main` before tagging a release. The scheduled runs do not cover every main commit, and the release check accepts only a full run on the exact commit. See the [release procedure](desktop-release.md).

`nightly.yml` uses the same weekdays because it needs that full run too. Change both schedules together. Return to a daily run once the macOS and Windows jobs all run on self-hosted runners (#844, #949). If only some of them move, keep three runs a week for the jobs that still use hosted runners.

## Pull request scope

[The path rules](../scripts/ci-paths.mjs) compare the test merge with its first parent. Ordinary docs and top-level Markdown can skip the Linux jobs. Guide tests, their inputs (including README, DESIGN and the PR template), and package sources still get checked. Missing path outputs keep the jobs enabled, including `desktop`. The engine, trading probe, video engine, shared Rust configuration and CI workflow trigger Rust checks.

Gitleaks scans every commit in `HEAD^1..HEAD` on PRs that run checks, including intermediate commits. Other events scan all history. PRs run all lint rules and typecheck every project using TypeScript build information saved by main. Prettier checks existing changed paths, falling back to the whole repository for large changes or configuration updates. Main, scheduled and manual checks start without restored type information and check all formatting.

[The static demo](../.github/workflows/demo.yml) publishes on main changes to the web app, its workspace dependencies, build configuration or the workflow itself. Manual dispatch remains available.

## Timing and cache baseline

These measurements predate the split above. `check` ran on macOS at the time.

The table shows seconds from run creation to job start, then seconds from job start to completion, for the first attempt of each run on 2026-12-28 UTC. The timeout column is the configured ceiling in minutes. The last column counts explicit cache hits in the logs across these three attempts.

| Job | [main](https://github.com/inho-team/pitter/actions/runs/52323647336/attempts/1) | [Android change](https://github.com/inho-team/pitter/actions/runs/52318504119/attempts/1) | [Documentation change](https://github.com/inho-team/pitter/actions/runs/52318510086/attempts/1) | Timeout | Cache hits |
| --- | --- | --- | --- | --- | --- |
| secrets | 8 / 10 | 8 / 10 | 8 / 12 | 10 | No cache |
| cargo-audit | 9 / 19 | 8 / 16 | 8 / 18 | 10 | No cache |
| smoke | 8 / 92 | 7 / 47 failed | 9 / 90 | 10 | pnpm 3/3 |
| check | 3 / 1330 | 4 / 1385 | 5 / 1191 | 30 | pnpm 3/3, Rust 3/3 |
| video-engine | 3 / 412 | 4 / 223 | 5 / 254 | 40 | Cargo 3/3 |
| windows | 3 / 1108 | 4 / 85 failed | 4 / 68 failed | 40 | pnpm 3/3, Rust 1/1 reached |

The former source archive download caused both Windows failures and the smoke failure. The build no longer uses that archive.

The Windows installer step took 570 seconds on main, 564 and 438 seconds on the successful PR reruns. The Windows Rust cache now includes the video workspace's actual target directory. The action tracks manifests, Cargo locks, toolchains and compiler identity. The key also tracks the Windows FFmpeg inputs, pnpm lock and workflow. Cargo still builds from checked-out sources with locked dependencies. Stable and scheduled desktop builds require a complete green full run on main and retain their full installer matrix.

After merging, compare a cold and warm main run plus a docs and an app PR. Use `gh run view RUN_ID --attempt 1 --json createdAt,jobs` and `gh run view RUN_ID --attempt 1 --log`. Compare the same steps separately, record cache hits and exclude failed steps from speedup calculations. Do not combine rerun start times with the original creation time. No post-change timing has been measured yet.

## Package tests on Linux

On a pull request, `node scripts/test-affected.mjs --pr` compares the checked-out merge with its first parent. It checks both sides of moves and runs tests for changed packages and their direct and transitive consumers. It also includes the cross-package voice tests. Use `--dry-run` to inspect the commands on a merge checkout.

Root configuration, workflow or script changes, package manifests, protocol, app-core, core-runtime, unknown paths and an unavailable or empty comparison select the full Linux suite. Documentation alone needs no package tests. The separate documentation guards still run whenever the check job runs. Desktop Electron tests stay on macOS. The `desktop` job uses the same package selection. Main pushes, scheduled checks and manual runs retain all Linux package tests.

## Electron stability

The [original retry change](https://github.com/inho-team/pitter/pull/144) reported timeouts in browser-phone, quit, browser-ui and browser-agent. In [51506646707](https://github.com/inho-team/pitter/actions/runs/51506646707) and [51651836429](https://github.com/inho-team/pitter/actions/runs/51651836429) the element picker timed out waiting for an image. [51592408048](https://github.com/inho-team/pitter/actions/runs/51592408048) timed out filling a phone sign-in field. [51689736190](https://github.com/inho-team/pitter/actions/runs/51689736190) retried the picker and failed at a different step. [52249824870](https://github.com/inho-team/pitter/actions/runs/52249824870) measured missing title-bar controls and retried the remote setup with an app already running. None of the three first attempts above logged a desktop pass after retry.

In [52390608719, attempt 2](https://github.com/inho-team/pitter/actions/runs/52390608719/attempts/2), the app prompt remained visible after dismissal. The retry waited for a microphone prompt on the same origin where the first attempt had already saved a refusal. The permission test now starts its own site so that it does not inherit another attempt's decisions. The cause of the original app prompt failure is still under investigation.

Desktop tests run serially without retries. CI prints per-test timing through Vitest's slow-test threshold. The picker waits for the correct page, mouse handling and debugger attachment, and title-bar measurements wait for the controls. These conditions address setup races. The original missing image and phone field have no confirmed single cause. Track the next seven days of both desktop jobs for timeout errors and record the first failed step before rerunning.

### Electron follow-up, December 30–31, 2026

Six of seven manual workflows on main passed the macOS desktop suite on the first attempt. The seventh failed an assertion and passed on the second attempt. None of the eight macOS jobs reported a desktop timeout. All six distinct revisions ran serially with zero test retries.

The table covers manual starts from December 30 at 08:33 UTC through December 31 at 06:38 UTC. The last two columns show whole-file durations in seconds on the successful attempt.

| macOS job | Revision | Desktop result | Phone browser | Scene UI |
| --- | --- | --- | ---: | ---: |
| [163138954958](https://github.com/inho-team/pitter/actions/runs/52712801174/job/163138954958) | `ee093cd29` | 553 passed | 13.75 | 50.67 |
| [163179661264](https://github.com/inho-team/pitter/actions/runs/52724906050/job/163179661264) | `4b2843966` | 553 passed | 12.66 | 57.93 |
| [163272804748](https://github.com/inho-team/pitter/actions/runs/52752525130/job/163272804748) | `4b2843966` | 553 passed | 10.07 | 40.55 |
| [163613487155](https://github.com/inho-team/pitter/actions/runs/52852525375/job/163613487155) | `0780396e4` | 556 passed | 14.18 | 49.43 |
| [163714943235](https://github.com/inho-team/pitter/actions/runs/52882658972/job/163714943235) | `c593be20e` | 579 passed | 12.50 | 47.82 |
| [163778973981](https://github.com/inho-team/pitter/actions/runs/52899971378/job/163778973981) | `dcac00a9c` | 593 passed on attempt 2 | 16.56 | 45.15 |
| [163828822059](https://github.com/inho-team/pitter/actions/runs/52917305792/job/163828822059) | `9ac23a042` | 593 passed | 13.95 | 57.07 |

Each job skipped two tests. On [the failed first attempt](https://github.com/inho-team/pitter/actions/runs/52899971378/job/163772105722), 592 passed. In `browser-login.test.ts`, a page used while the key opened late restored the cookie but lacked the saved local value after restart. The second attempt cannot establish why.

Earlier failures relevant to [#615](https://github.com/inho-team/pitter/issues/615) occurred outside this sample.

- The picker waited 30 seconds for a note card in [one run](https://github.com/inho-team/pitter/actions/runs/52470545005/job/162320889332) and [again](https://github.com/inho-team/pitter/actions/runs/52512773104/job/162462432684). A permanent wheel listener could signal readiness before the picker attached. [#790](https://github.com/inho-team/pitter/pull/790) waits for the picker’s mouse and keyboard listeners and fixes the event timestamps in the wheel zoom test.
- The [phone scroll assertion](https://github.com/inho-team/pitter/actions/runs/52612381857/job/162805693035) saw no movement. [#843](https://github.com/inho-team/pitter/pull/843) waits for touch delivery and scrolling before release. The [second attempt](https://github.com/inho-team/pitter/actions/runs/52612381857/job/162822887219) failed in the extension suite, including a 30-second context-menu click timeout.
- The [broken scene test](https://github.com/inho-team/pitter/actions/runs/52676102003/job/163018660945) waited 20 seconds for an alert. [#877](https://github.com/inho-team/pitter/pull/877) captures version, frame and event information on failure. The cause remains open.

This sample covers less than one day of starts. Continue the seven-day review using the first attempt of each job that ran Electron. A green Linux check provides no desktop result.

## Independent builds

Run `node --test scripts/independent-build.test.mjs` before building. Use a clean profile for runtime tests and a separate copy for upgrade tests. The old scheduled conformance workflow is retired.
