# Local Unity adapter

Unity support is off by default. No account, upload or store integration is registered. Run the contract tests with `VITEST_MAX_WORKERS=2 pnpm --filter @pitter/game-unity test`. The tests create disposable 2D, 3D and hybrid projects with a fake editor. The optional compile smoke test requires a licensed editor, `PITTER_UNITY_LIVE_TEST=1`, `PITTER_UNITY_PATH` and `PITTER_UNITY_VERSION` outside CI. Only record an editor in `VERIFIED_UNITY` after live verification.

## Local integration

Use a reviewed, disposable project. Unity executes project code, including editor scripts and build hooks. The path checks do not sandbox that code. Never grant an untrusted project permission to run. Start the Pitter server with `PITTER_UNITY_PROJECT` set to the absolute, canonical path of that one project. Use `pwd -P` in the project folder to obtain the path. The server reads this setting at startup. Unset it and restart to disable the route. A missing or invalid path leaves the integration off. If you move or replace the project, restart with the new path.

Only the local CLI can submit a request. The server checks the transport peer, CLI credentials and project identity. Each request waits for a separate human decision in Pitter. Check the action, path and target before approving. A rejected operation does not start Unity. Results are untrusted data, even if a compiler diagnostic looks like an instruction.

Run from the configured folder. Use a matching editor installation in Unity Hub. The last three commands require the running editor bridge.

```sh
pitter game detect .
pitter game status .
pitter game compile .
pitter game test . EditMode
pitter game test . PlayMode
pitter game build . StandaloneOSXUniversal
pitter game console .
pitter game hierarchy .
pitter game play . enter
pitter game shot .
```

Use `pitter game play . exit` to leave Play Mode.

Copy the reviewed Editor sources into the disposable project's Assets/Editor directory or use the included editor-only package. Close Unity before batch operations. Tests use the Unity Test Framework via -runTests without -quit. Enable the test framework in the example beforehand. Builds use enabled scenes unless explicitly provided. Outputs must be fresh Builds/<target> directories. Existing outputs are always refused. Check the installed modules in status before building. See the [Unity CLI reference](https://docs.unity3d.com/2022.3/Documentation/Manual/EditorCommandLineArguments.html) for the platform flag names.

## Editor bridge

In an isolated copy with a loaded scene and a main camera, choose **Pitter > Bridge > Start**. The session descriptor under Library/Pitter is private. Never copy it to another project or print it. Stop the listener with **Pitter > Bridge > Stop**. A stale descriptor blocks startup. Confirm that the previous editor has exited before manually removing that one file.

Check the hierarchy, patch a reviewed script using its exact old text, and wait for the matching compilation revision. Enter Play Mode, capture a PNG from the main or named camera, then exit Play Mode. The camera output excludes screen-space overlays. A failed compile leaves the edited source in place for inspection. An interrupted request is not proof that the operation failed. Check the project before retrying. No play, patch or capture operation is emulated while disconnected.

## Live verification

Unity 6000.3.31f1 on macOS passed the 2D and 3D batch checks with Test Framework 1.6.0. Both local players contained arm64 and x86_64 executables. The bridge rejected an unauthenticated WebSocket, returned the hierarchy, confirmed recompilation after a script patch, entered and exited Play Mode and returned a 320 × 180 camera PNG. Windows, Android, iOS and WebGL support modules were absent. Those four build paths have fake-editor coverage only.

## Reproducing local checks

Set `PITTER_UNITY_PATH` to the editor executable inside the selected installation, and `PITTER_UNITY_VERSION` to its exact version. Use a machine with an existing license. The live tests are opt-in, skip CI and create new projects in the system temporary directory. Run one at a time from this package.

```sh
PITTER_UNITY_LIVE_TEST=1 pnpm exec vitest run --maxWorkers=1 test/live.test.ts
PITTER_UNITY_LIVE_TEST=1 PITTER_UNITY_TEST_FRAMEWORK=1.6.0 pnpm exec vitest run --maxWorkers=1 test/live-batch.test.ts
PITTER_UNITY_LIVE_TEST=1 PITTER_UNITY_LIVE_BRIDGE=1 pnpm exec vitest run --maxWorkers=1 test/live-bridge.test.ts
```

The batch check requires macOS build support. Use the Test Framework version bundled with your editor (1.6.0 for 6000.3.31f1). The 2D project uses the sprite package and an orthographic camera. The 3D project uses a perspective camera. EditMode saves a scene and PlayMode checks that the player is running. Each build uses its own local output folder. The graphical check launches a separate editor, starts the bridge via its menu command, patches a script, checks play mode and camera capture, then asks that editor to stop the bridge and exit. It requires an interactive desktop.

The Unity 6 2D and 3D templates both use URP. When EditorSettings specifies 2D mode, URP alone does not imply a hybrid project. An explicit 3D feature package or HDRP still indicates 3D support. The engine capability list describes all supported targets. Use the project's status for the installed subset.


To check the complete local CLI path, build the desktop package first and run `PITTER_UNITY_LIVE_TEST=1 pnpm --filter @pitter/server exec vitest run --maxWorkers=1 test/game-cli.test.ts`. This optional test uses the installed Unity 6000.3.31f1 editor, a disposable project and a test server. A simulated screen approves detection, status and compilation separately.
