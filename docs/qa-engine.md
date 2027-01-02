# Automated screen checks

[Documentation](README.md) · [Build and maintain Pitter](README.md#build-and-maintain-pitter)

The [QA workflow](../.github/workflows/qa.yml) opens important screens of the [static demo](development.md#try-the-static-demo) on each pull request that changes the web UI or a package it renders from. It compares pictures and checks contrast, labels, layout, keyboard focus and runtime errors. It uses windows of 1440×900, 1280×800 and 390×844, each in the dark and the light theme. The screens and the steps that reach them are in [`screens.ts`](../apps/web/e2e/qa/screens.ts). The checks are in [`packages/qa-engine`](../packages/qa-engine).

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

## Check the desktop window

[`window-checks.test.ts`](../apps/desktop/test/window-checks.test.ts) opens the built desktop app with an empty temporary profile and its own server. It runs the same checks, except for the comparison of pictures, on the start screen, phone access, settings and tickets. CI runs it in the macOS and Windows jobs, three times a week and on request, and uploads the bundle as `qa-window-macos` and `qa-window-windows`.

```sh
pnpm --filter @pitter/web build
pnpm --filter @pitter/desktop build
pnpm --filter @pitter/desktop exec vitest run test/window-checks.test.ts
```

The bundle is in `apps/desktop/test-results/qa-bundle/`. To accept a finding for now, add it to [`window-known-findings.json`](../apps/desktop/test/window-known-findings.json) in the same way as [for the screen checks](#add-or-remove-a-known-finding).

## Stress runs

The [stress workflow](../.github/workflows/qa-stress.yml) runs every Sunday at 16:17 UTC and before a release, never on pull requests. The first run took 31 Linux minutes. The tests are in [`apps/web/e2e/stress/`](../apps/web/e2e/stress).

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

| What | Medians on the hosted runner | Budget |
| --- | --- | --- |
| Demo opens in the frame | LCP 1040–1420 ms, CLS 0.002, longest task 129–243 ms, blocked 112–364 ms | 2500 ms, 0.05, 400 ms, 600 ms |
| 40 tab switches | INP 88–112 ms, longest task 63–78 ms, 9–19% of frames dropped, longest frame 67 ms | 200 ms, 150 ms, 30%, 120 ms |
| 135 letters typed | INP 24–32 ms, no long task, no frame dropped, longest frame 17 ms | 100 ms, 100 ms, 5%, 100 ms |
| Long conversation scrolled | No long task, no frame dropped, longest frame 17 ms | 100 ms, 5%, 100 ms |
| Lighthouse, app outside a frame | LCP 1423–1512 ms, CLS 0.0003, blocked 0–28 ms | 2500 ms, 0.05, 150 ms |
| Lighthouse, page around the demo | LCP 682–683 ms, CLS 0.002, blocked 0–41 ms | 1200 ms, 0.05, 150 ms |

The ranges are the medians of five runs of the workflow on January 1, 2027. The speed of the hosted runner varies, most of all for dropped frames, so the budgets catch large slowdowns only. A desktop is usually faster and drops about 1% of the frames in the tab switches. INP needs a click or a key press, so loading and scrolling have none.

## Try the demo with AI personas

Four AI personas use the demo like people who have never seen it, and say what confuses them. Run them by hand, for example before a release. No workflow does it, because CI has no signed-in model and the comments are not a pass or fail. You need the [Claude Code](https://claude.com/claude-code) CLI, signed in on your computer. Each step is one model call.

Serve the demo as described above, then run all personas or name some of them.

```sh
PITTER_DEMO_URL=http://127.0.0.1:4178/pitter/ pnpm --filter @pitter/web qa:personas -- --persona newbie_ko
```

`--persona` can be repeated. `--model` and `--effort` choose the model, `sonnet` with `medium` effort by default. `--seed` changes the typing mistakes.

| Persona | What the harness enforces |
| --- | --- |
| `newbie_ko` | Mouse, light theme, a few typing mistakes, gives up early |
| `power_dev` | Mouse and keyboard, dark theme |
| `mobile_3g` | 390×844 touch screen, slow 3G, many typing mistakes |
| `a11y_large` | Keyboard only, 150% browser zoom, one goal in the light theme and one in the dark. Also runs the accessibility and layout checks on the last screen of each goal. |

The limits are in [`personas.ts`](../packages/qa-engine/src/persona/personas.ts). The goals, and the check that tells whether each one was really reached, are in [`goals.ts`](../apps/web/e2e/qa/personas/goals.ts).

### What the model knows

The model gets the persona, the wish, its own earlier steps, a list of the elements in view and a picture. It never gets a link target, a selector, the name of a scenario or the success check. The demo's own address and password values are removed from the list. The picture is not altered, so use sample data only.

The CLI runs in an empty temporary folder without tools, MCP servers, settings or a saved session, and an answer from a process that has tools is refused. The CLI itself still adds the signed-in email address, the folder path, the operating system and the date. The model is told to ignore them.

### Read the results

Everything is in `apps/web/test-results/qa-personas/`. Each persona has a [bundle](#read-a-bundle) with two more files, and one file covers all bundles in the folder.

| File | Contents |
| --- | --- |
| `<persona>/friction-log.md` | How each goal went in the persona's words, where it hesitated, and every step with all comments |
| `<persona>/transcript.json` | Every prompt and reply, for checking a doubtful comment |
| `issue-candidates.md` | Problems from all personas, with the same problem listed once |

Models misread pictures and complain about things that are fine. Look at the pictures before you open an issue. Nothing is opened for you. Small remarks about a step that otherwise went well are only in the friction log.

A goal is marked `failed` in the manifest, and never counts as clean, if the app did not open or the model sent two unusable replies in a row. The command fails only if no goal could be judged.

### Use another agent

A driver implements `PersonaDriver` in [`driver.ts`](../packages/qa-engine/src/persona/driver.ts). Its one method, `decide`, gets a turn and returns the reply as an object, which the loop validates. [`claude.ts`](../packages/qa-engine/src/persona/claude.ts) is an example. To plug in Midscene, Stagehand or browser-use, use only the part that plans the next action and convert its plan to one of the actions in [`actions.ts`](../packages/qa-engine/src/persona/actions.ts). Do not let it operate the page. The harness does that, which is why a keyboard-only persona stays keyboard-only with any driver.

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

[`apps/mobile/maestro`](../apps/mobile/maestro) holds [Maestro](https://docs.maestro.dev) flows for the practice screen, pairing, the tabs, tickets and answering a question from a phone that has to be unlocked first. They look for English texts, so set the device to English. CI also checks that every command, file and text in them exists.

[`qa-phone.yml`](../.github/workflows/qa-phone.yml) builds the Android app and runs the flows on an emulator (Pixel 6, Android 15) that GitHub hosts. It runs when a pull request changes the flows or their scripts, once a week and on request, and takes about 20 minutes. The artifact `qa-phone-android` holds the bundle, the screenshots and the logs. Its `review` folder has the same six screens folded and unfolded, in the light theme and the default skin. Use that set for a design review. The run fails if a warning message covers one of them. The emulator has no Google services, so nothing here covers push notifications. **The flows have not run on iOS.**

With one Android emulator started and a debug build of the app, the same script runs the flows on your computer. It needs `adb` and `maestro` in `PATH`, and macOS or Linux for the test server.

```sh
pnpm --filter @pitter/mobile qa:phone <debug APK>
```

To run the steps yourself, or on an iOS simulator, start the test server and the app in two terminals. The flows pair over `http`, which only a development build accepts.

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

1. Add the vendor's snippet to your own copy of the page. Do not commit it. Record only yourself, with masking on. The demo forbids every connection, so its `Content-Security-Policy` must also allow the address of your server in `connect-src`, and that of the snippet in `script-src`.
   - PostHog: turn on autocapture, [`capture_dead_clicks`, `capture_exceptions`](https://posthog.com/docs/libraries/js/config) and [web vitals](https://posthog.com/docs/web-analytics/web-vitals), and set [`maskAllInputs` and `maskTextSelector: '*'`](https://posthog.com/docs/session-replay/privacy).
   - OpenReplay: point [`ingestPoint`](https://docs.openreplay.com/en/sdk/constructor/) at your own server and set `privateMode: true`.
2. Save the events as a file. For PostHog, use the answer of the [events API](https://posthog.com/docs/api/events) or a [batch export](https://posthog.com/docs/cdp/batch-exports/s3) as uncompressed JSON lines. For OpenReplay, use the answer of the session events API (`POST /public/:projectKey/sessions/:sessionId/events`). Ask for the `columns` `$current_url`, `$properties` and `issue_type`, because the server leaves out the rest. It sends 200 events at most, so save every `page` in one file, one answer per line.
3. Import the file. Give the size of the window you recorded.

```sh
pnpm --filter @pitter/qa-engine qa:import -- replay --file events.json --out build/replay-bundle \
  --url http://127.0.0.1:4178/pitter/ --commit <hash> --app-version <version> --size 1440x900 --theme dark --lang ko
```

| Signal | PostHog | OpenReplay |
| --- | --- | --- |
| Dead click | `$dead_click` | `issue_type` `dead_click` or `ml_dead_click` |
| Rage click | `$rageclick` | `issue_type` `click_rage` or `ml_click_rage` |
| Error | `$exception` | `ERROR` |
| Slow response | `$web_vitals` with an INP above 200 ms | Not in the documented events |
| Slow frame or long task | Not in the documented events | Not in the documented events |

The replay file that PostHog exports from a session is not supported, because its contents are not documented.

The PostHog signals were checked with events that posthog-js 1.469.0 recorded in the demo and sent to a local stand-in for the server. No export from a PostHog or OpenReplay server has been imported yet. The OpenReplay format follows its documentation and its server code of January 1, 2027.

The bundle leaves out element texts, attribute values, typed values, query strings, quoted text in errors, and who the person was. A part of an address that is not a plain lowercase word becomes `:id`. A plain word can still be a name, so read the bundle before you share it. Delete the export when you are done.

Bundles from phones and recordings hold findings to look into, not steps to replay. Reproduce one in the demo before you promote it.
