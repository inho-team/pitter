# Run and debug a local project

Open **Logs** in the desktop app and select **Run and debug**. On a Mac you can press Command+K and search for Logs. Select the project and branch. Review the command before approving it. A program runs with your operating system permissions. Only run code you trust.

## Try a breakpoint

Save the following as `login.cjs` at the top of a local project.

```js
function login(name) {
  const label = name.trim()
  return label || 'Guest'
}
console.log(login(null))
```

1. Refresh the run configurations. Select `login.cjs` and enter line 2.
2. Select **Debug** and approve the launch. Look for `name` in the first frame. Its value is `null`.
3. Select **Continue**. The call fails. Select a location in the output to open the current file near that line.
4. Select **Draft a question for the assistant**. Review the selected output and variables before sending. Remove any private data. Ask the assistant to propose an edit and run the same check.
5. Review the proposed replacement. The expression `(name ?? '').trim()` handles this input. Approve the edit only if it matches your intent.
6. Select **Run again** or approve the assistant's retry. Continue past the breakpoint. Expect `Guest` and a successful exit. Use **Previous run** to compare the output. The source pane always reads the file currently on disk.

The local command and bot instructions are in [Pitter debugging](../packages/cli/src/skills/pitter-debugging.md). The bot can read approved runs and control a paused program. Launching a program, sharing a source excerpt with a command and applying a proposed edit have separate desktop confirmations. A changed launch target or stale edit requires a fresh request.

## Supported configurations

- Root-level `.js`, `.cjs`, `.mjs` and `.py` files appear automatically. For Python debugging, install `debugpy` in the interpreter Pitter can find as `python3` on macOS or `python` on Windows.
- For a nested entry point, use a JSON file named `.vscode/launch.json` without comments. Use a launch configuration with a name, type, program and optional literal arguments. Types include `node`, `pwa-node`, `python` and `debugpy`. Use the project root for the working directory. Custom runtimes, environment overrides, prelaunch tasks and attaching to existing processes are outside this flow.
- The package script picker supports direct Node and Python file invocations and project-local tools under `node_modules/.bin` on POSIX. It does not expand shell variables, run pipelines or invoke lifecycle hooks. Choose a file configuration to set a breakpoint.
- The debugger supports one initial breakpoint and step over, into and out. Local values come from the first project frame. Large objects may appear by type. Stepping uses runtime files without source map translation.

## Inspect one browser tab

Open **Logs → Network**, select a Pitter browser tab you own, then select **Record requests**. Reproduce the problem. Compare the method, origin, response status and duration. A valid version 00 response `traceparent` can supply a trace ID. The recorder omits paths, query strings, bodies and raw headers. **Stop recording** returns a final snapshot and clears the host buffer. The current view may keep showing that snapshot.

## Limits and privacy

The server keeps up to eight active runs and 32 recent runs in memory. Each run retains its last 500 output lines. Older lines can remain visible in an open tab. Restarting the server clears run history. Network recording keeps at most 200 completed requests per enabled tab.

Credential filters cover recognizable patterns. They cannot detect every secret. Check output before sharing it. Local commands with access to Pitter can read run history. Registered phones and remote commands do not receive these debugging endpoints.
