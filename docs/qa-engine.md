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

## Turn a finding into a regression test

Do this for a finding that a person has confirmed and filed as an issue. The issue number is the confirmation, so it is required.

```sh
pnpm --filter @pitter/web qa:promote -- --bundle apps/web/test-results/qa-bundle --finding <fingerprint> --issue 1000
```

The command writes one test to `apps/web/e2e/qa/regressions/`, where the screen checks above also run it. The test opens the same view at the same size, theme and language, and repeats the recorded steps.

- For contrast, labels, layout, keyboard focus and runtime errors, the test repeats the check and is complete. It fails if the rule is broken anywhere in the view, not only at the element that was found.
- Any other finding needs a person to say what to assert. The test holds the reproduction, the expected and the actual result, and fails until you replace its last line.

Run the test against the version with the defect first. It must fail there and pass on the fix.

A view that is not in `screens.ts` also needs `--scenario` with a key from [`scenarios.ts`](../apps/web/src/demo/scenarios.ts). The command refuses unknown fingerprints, views that failed, changed pictures, steps that hold personal data, bundles from phones or recordings, and a file that already exists. Changed pictures are guarded by their baseline.

## Regression scenarios

These defects were found in the demo by hand. Each test below fails if the defect comes back. `demo.pw.ts` files and `e2e/qa` run in the QA workflow, and the files in `test/` run in CI. Paths start at `apps/web/`.

| Issue | Guarded by |
| --- | --- |
| #998 SSH sign-in | `e2e/connections/demo.pw.ts`, `test/files.test.tsx` |
| #999 SSH demo terminal | `test/demo-scenarios.test.ts` |
| #1000 Database form contrast | `e2e/qa/regressions/`, `e2e/database/demo.pw.ts` |
| #1001 Demo chat replies | `test/demo-scenarios.test.ts` |
| #1002 Approval in the wrong session | `test/demo-scenarios.test.ts` |
| #1003 Studio ruler | `e2e/studio/demo.pw.ts` |
| #1004 Activity time and project | `e2e/demo.pw.ts` |
| #1005 Ticket lists | `e2e/tickets/demo.pw.ts` |
| #1006 Device readings | `test/mock-machine.test.ts`. Not fixed: the readings offer no way to stop or open a process. |
| #1007 File name conflicts | `e2e/remote-files/demo.pw.ts`, `test/files.test.tsx` |
| #1008 Changes demo | `test/demo-scenarios.test.ts` |
| #1009 Design checklist | No test. The issue is open, and its items need a design decision first. |
| #1010 Interaction checklist | A1 `test/mobile-sheet-escape.test.tsx`, A3 as #1005, A4 `test/tidy-tool.test.tsx`, A6 as #998, A7 (the name of the field) `test/queue-list.test.tsx`, A8 `test/prompt-starter.test.tsx`, A11 `test/files.test.tsx`. Not fixed: A5, A9, A10 and A12 to A16. A2 still switches to the phone view, and `e2e/demo.pw.ts` guards the notice that says so. |

## Check the phone app

[`apps/mobile/maestro`](../apps/mobile/maestro) holds [Maestro](https://docs.maestro.dev) flows for the practice screen, pairing, the tabs, tickets and answering a question. They look for English texts, so set the device to English.

**No device has run these flows yet.** CI only checks that every command, file and text in them exists.

Use a Mac with Maestro installed and one simulator or emulator started. The flows pair over `http`, which only a development build accepts. Start the test server and the app in two terminals.

```sh
pnpm --filter @pitter/mobile fake-server
pnpm --filter @pitter/mobile ios
```

For Android, run `adb reverse tcp:47991 tcp:47991` and use `android` instead of `ios`. Then run the flows and turn the result into a bundle. The server keeps answers, so restart it before each run.

```sh
maestro test --format junit --output build/report.xml --test-output-dir=build/maestro apps/mobile/maestro
pnpm --filter @pitter/qa-engine qa:import -- maestro --report build/report.xml --artifacts build/maestro/<run> \
  --out build/phone-bundle --url http://127.0.0.1:47991 --commit "$(git rev-parse HEAD)" --app-version <version> \
  --size 390x844 --theme light --lang en
```

`<run>` is the folder named after the start time. Give the size, theme and language of the device, because Maestro does not report them. Import one device at a time.

## Import a recording of real use

Pitter contains no recording or analytics code and sends nothing to such a service. If you record a private copy for yourself with PostHog or a self-hosted OpenReplay, you can turn its export into a bundle on your computer.

1. Add the vendor's snippet to your own copy of the page. Do not commit it. Record only yourself, with masking on.
   - PostHog: turn on autocapture, [`capture_dead_clicks`, `capture_exceptions`](https://posthog.com/docs/libraries/js/config) and [web vitals](https://posthog.com/docs/web-analytics/web-vitals), and set [`maskAllInputs` and `maskTextSelector: '*'`](https://posthog.com/docs/session-replay/privacy).
   - OpenReplay: point [`ingestPoint`](https://docs.openreplay.com/en/sdk/constructor/) at your own server and set `privateMode: true`.
2. Save the events as a file. For PostHog, use the answer of the [events API](https://posthog.com/docs/api/events) or a [batch export](https://posthog.com/docs/cdp/batch-exports/s3) as uncompressed JSON lines. For OpenReplay, use the answer of the session events API (`POST /public/:projectKey/sessions/:sessionId/events`).
3. Import the file. Give the size of the window you recorded.

```sh
pnpm --filter @pitter/qa-engine qa:import -- replay --file events.json --out build/replay-bundle \
  --url http://127.0.0.1:4178/pitter/ --commit <hash> --app-version <version> --size 1440x900 --theme dark --lang ko
```

| Signal | PostHog | OpenReplay |
| --- | --- | --- |
| Dead click | `$dead_click` | `issue_type` `dead_click` |
| Rage click | `$rageclick` | `issue_type` `click_rage` |
| Error | `$exception` | `ERROR` |
| Slow response | `$web_vitals` with an INP above 200 ms | Not in the documented events |
| Slow frame or long task | Not in the documented events | Not in the documented events |

The replay file that PostHog exports from a session is not supported, because its contents are not documented.

The bundle leaves out element texts, attribute values, typed values, query strings, quoted text in errors, and who the person was. A part of an address that is not a plain lowercase word becomes `:id`. A plain word can still be a name, so read the bundle before you share it. Delete the export when you are done.

Bundles from phones and recordings hold findings to look into, not steps to replay. Reproduce one in the demo before you promote it.
