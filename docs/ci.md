# CI operations and run measurements

[Documentation](README.md) · [Build and maintain Pitter](README.md#build-and-maintain-pitter)

Use the [workflow](../.github/workflows/ci.yml) for current jobs and the [development guide](development.md#run-checks) to run checks locally. The measurements below describe individual runs.

## When each job runs

| Event | Jobs |
| --- | --- |
| Pull request, push to main | `secrets`, `cargo-audit`, `check` and `smoke` on Linux |
| Pull request that changes the web UI or a package it renders from | `demo` in [qa.yml](../.github/workflows/qa.yml) on Linux, described in [automated screen checks](qa-engine.md) |
| Monday, Wednesday and Friday at 15:41 UTC, or by hand | All `ci.yml` jobs above, plus `mac`, `video-engine` and `windows` |

Private repositories pay for each runner minute, and macOS costs about ten times as much as Linux. The desktop tests open Electron windows, so they run only in the `mac` job. A macOS or Windows problem can therefore reach main and stay unnoticed until the next scheduled run, up to three days later.

Start a full run on a branch that changes the desktop app, native code, the video engine or an installer:

```bash
gh workflow run ci.yml --ref BRANCH
```

Do the same with `--ref main` before tagging a release. The scheduled runs do not cover every main commit, and the release check accepts only a full run on the exact commit. See the [release procedure](desktop-release.md).

`nightly.yml` uses the same weekdays because it needs that full run too. Change both schedules together. Return to a daily run once the macOS and Windows jobs all run on self-hosted runners (#844, #949). If only some of them move, keep three runs a week for the jobs that still use hosted runners.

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

The Windows installer step took 570 seconds on main, 564 and 438 seconds on the successful PR reruns. The Windows Rust cache now includes the video workspace's actual target directory. The action tracks manifests, Cargo locks, toolchains and compiler identity. The key also tracks the Windows FFmpeg inputs, pnpm lock and workflow. Cargo still builds from checked-out sources with locked dependencies. There are no path filters. Stable and scheduled desktop builds require a complete green full run on main and retain their full installer matrix.

After merging, compare a cold and warm main run plus a docs and an app PR. Use `gh run view RUN_ID --attempt 1 --json createdAt,jobs` and `gh run view RUN_ID --attempt 1 --log`. Compare the same steps separately, record cache hits and exclude failed steps from speedup calculations. Do not combine rerun start times with the original creation time. No post-change timing has been measured yet.

## Electron stability

The [original retry change](https://github.com/inho-team/pitter/pull/144) reported timeouts in browser-phone, quit, browser-ui and browser-agent. In [51506646707](https://github.com/inho-team/pitter/actions/runs/51506646707) and [51651836429](https://github.com/inho-team/pitter/actions/runs/51651836429) the element picker timed out waiting for an image. [51592408048](https://github.com/inho-team/pitter/actions/runs/51592408048) timed out filling a phone sign-in field. [51689736190](https://github.com/inho-team/pitter/actions/runs/51689736190) retried the picker and failed at a different step. [52249824870](https://github.com/inho-team/pitter/actions/runs/52249824870) measured missing title-bar controls and retried the remote setup with an app already running. None of the three first attempts above logged a desktop pass after retry.

In [52390608719, attempt 2](https://github.com/inho-team/pitter/actions/runs/52390608719/attempts/2), the app prompt remained visible after dismissal. The retry waited for a microphone prompt on the same origin where the first attempt had already saved a refusal. The permission test now starts its own site so that it does not inherit another attempt's decisions. The cause of the original app prompt failure is still under investigation.

Desktop tests run serially without retries. CI prints per-test timing through Vitest's slow-test threshold. The picker waits for the correct page, mouse handling and debugger attachment, and title-bar measurements wait for the controls. These conditions address setup races. The original missing image and phone field have no confirmed single cause. Track the next seven days of both desktop jobs for timeout errors and record the first failed step before rerunning.

## Independent builds

Run `node --test scripts/independent-build.test.mjs` before building. Use a clean profile for runtime tests and a separate copy for upgrade tests. The old scheduled conformance workflow is retired.
