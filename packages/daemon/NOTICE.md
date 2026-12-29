# Attribution notices

Pitter's [terminal holder](../../docs/terminal-holder.md) runs a private Node.js process with [node-pty](https://github.com/microsoft/node-pty) 1.2.0-beta.19 (MIT). The lockfile pins the npm archive. Packaging and installation check the platform binaries against the SHA-256 digests in `src/install/pty-files.ts`. Windows uses the bundled Microsoft ConPTY DLL and OpenConsole executable. macOS uses the Unix PTY addon and spawn helper.

Windows terminals use the MIT-licensed [@seydx/win-job 0.1.0](https://github.com/seydx/win-job/tree/84948f5579bf7b0eef4198e30e1740cefd713a6b) native addon. `scripts/pty.mjs` pins the SHA-512 digests of the x64 and arm64 npm archives. Packaging and installation check the extracted addon against the SHA-256 digest for the target architecture.

The terminal status vocabulary (OSC 7501) and compatibility with earlier terminal sessions follow [Orca](https://github.com/stablyai/orca) at commit `2bff2a6317e7cfbd7edc011fe96d4649975b696e` (MIT, Copyright (c) 2026 Lovecast Inc.). THIRD-PARTY.txt retains that attribution.

The scheduled task that starts at login (`src/install/task-xml.ts`) follows the setup of t3code (https://github.com/pingdotgg/t3code, commit `c567c1a`, MIT, Copyright (c) 2026 T3 Tools Inc.).

Both installers include THIRD-PARTY.txt and NODE-LICENSE.txt. The Windows bundle includes Microsoft ConPTY. The Mac bundle includes the screen app.
