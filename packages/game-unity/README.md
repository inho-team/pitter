# Local Unity adapter

[Documentation](../../docs/README.md) · [Implementation references](../../docs/README.md#implementation-references)

The local desktop Studio uses the adapter through a native project picker and a separate confirmation for each action. Only the authenticated local CLI can request agent actions. Paired Studio clients can request the named editor operations. The Mac approves remote selection and each operation separately. Only the result of that operation is returned. The agent CLI and game skill remain local. Run the contract tests with `VITEST_MAX_WORKERS=2 pnpm --filter @pitter/game-unity test`. The tests create disposable 2D, 3D and hybrid projects with a fake editor. The optional compile smoke test requires a licensed editor, `PITTER_UNITY_LIVE_TEST=1`, `PITTER_UNITY_PATH` and `PITTER_UNITY_VERSION` outside CI. Only record an editor in `VERIFIED_UNITY` after live verification.

## Local agent access

Open **Studio → Game → Choose Unity project** in the desktop app. Select a reviewed copy. In its root, run `pitter skills get pitter-game` for the complete guide. Start with `pitter game inspect .` and `pitter game status .`. The picker establishes the only permitted project. Each CLI request shows a native confirmation with its operation, project, and any batch executable and target. Cancel declines the request. The desktop panel shows the latest operation, result and current session data. Selecting another project resets the panel. The CLI receives a redacted JSON result inside `<game-data>`.

With the bridge running, use `pitter game hierarchy .`, `pitter game play . enter`, `pitter game shot .`, `pitter game console .` and `pitter game play . exit`. With Unity closed, use `pitter game test . EditMode` or `pitter game test . PlayMode`. The CLI also supports `compile` and `build` for trusted projects with the editor package.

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

## Studio file review

For a reviewed local project, install the editor package from `unity/Pitter.EditorBridge/package.json`. The following actions work without starting the listener. The browser entry point `@pitter/game-unity/review` contains only parsers. It cannot start the editor or execute commands.

1. Load the desired scene in Unity. Enter Play Mode in the editor if you want a runtime snapshot. Choose **Pitter > Studio > Export Scene** to save the active hierarchy, component names and current play state to a new JSON file in `PitterArtifacts`.
2. Choose **Pitter > Studio > Capture Main Camera** with a main camera present to save a 1920 × 1080 PNG in the same directory. The captured camera does not include screen-space overlays.
3. Run Edit Mode or Play Mode tests in Unity Test Runner and save the NUnit XML report.
4. Open these files independently in Studio’s game panel. Check the filenames when switching scenes because the files are independent. JSON and XML are limited to 8 MiB each, PNG to 32 MiB and 4096 pixels per side. Closing the panel clears the in-memory review. Never select the private bridge descriptor.

Only the local desktop exposes live commands. Choose a trusted disposable project, start the editor bridge and check the connection. The panel supports hierarchy, play, camera capture and console. Close the editor before running Edit Mode or Play Mode tests. The native dialog shows the exact action, project and batch executable. Remote windows and ordinary browsers use file review only.

### Live verification

Unity 6000.3.31f1 on Apple Silicon passed compilation, hierarchy, Play Mode entry and exit, camera capture, console access and Unity Test Framework 1.6.0 Edit Mode and Play Mode checks. Platform player builds were outside this check.

With the editor licensed and the first-launch terms handled, set `PITTER_UNITY_PATH` to the editor executable and `PITTER_UNITY_VERSION` to its exact version. Run these tests sequentially. Each creates a disposable project. The Studio test opens the editor and closes it when finished.

```sh
PITTER_UNITY_LIVE_TEST=1 pnpm --filter @pitter/game-unity exec vitest run test/live.test.ts
PITTER_UNITY_STUDIO_TEST=1 pnpm --filter @pitter/game-unity exec vitest run test/studio-live.test.ts
PITTER_UNITY_RUNNER_TEST=1 pnpm --filter @pitter/game-unity exec vitest run test/studio-runner.test.ts
PITTER_UNITY_AGENT_TEST=1 pnpm --filter @pitter/desktop exec vitest run test/unity-agent-live.test.ts
```

### Live transforms in Edit Mode

Install the local package from `unity/Pitter.EditorBridge/package.json` (also bundled at `Pitter.app/Contents/Resources/unity/Pitter.EditorBridge/package.json` on Mac). Use Pitter › Bridge › Start, select this project in Game Studio and open the Game tab on the paired phone. Run `pitter game hierarchy .` in the project root. For an object with ID -820 at local origin, run `pitter game transform . Layout -820 position 0,0,0 1.5,0,0`. Use position, rotation (Euler degrees) or scale and the exact current local XYZ followed by the desired XYZ.

Each approved edit shows a Scene view cursor, then applies one Undo operation. Save the scene yourself to persist it. The paired view can fetch the latest edit for 60 seconds. It receives the main camera image if available. A cursor inside the image requires the pivot to be in view. No desktop stream is captured. Operations are serialized.

## Create, shade, animate and delete objects

Use Editor Bridge 0.3.0 or newer. Read the active hierarchy before an edit and copy the exact id and stamp for the intended object. After an edit use the returned node or refresh the hierarchy. Never guess stamps or retry a declined operation. Work on one object at a time and ask for deletion only when requested.

```bash
pitter game create . Layout Sphere "Blue Orb" -1.5,0,0
pitter game hierarchy .
# Set id and stamp from the current node before each command.
pitter game material . Art "$id" "$stamp" '#22AAFF' 0.25,0.75
pitter game animation . Motion "$id" "$stamp" position 1 -1.5,1.5,0
pitter game animation . Motion "$id" "$stamp" position 1 remove
pitter game delete . Layout "$id" "$stamp"
```

Create a root Cube, Sphere, Capsule, Cylinder, Plane, Quad or Empty. Material edits copy the first shared material for this renderer. Pass RGB and optionally a metallic,smoothness pair from 0 to 1 on supported shaders. Deletion is limited to non-prefab objects without children.

Animation edits add, replace or remove an XYZ key on the local position, rotation (Euler degrees) or scale track, at 0–3600 seconds. The first key after zero also seeds the track's initial value at zero. Pitter Motion uses a scene-local looping Unity Animation clip that starts in Play Mode. Existing Animator controllers and unrelated clips are protected. The camera comparison samples the edited time. Save the scene explicitly in Unity to keep changes.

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
