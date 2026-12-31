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
| `a11y_large` | Keyboard only, 150% browser zoom, dark theme. Also runs the accessibility and layout checks on the last screen of each goal. |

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
