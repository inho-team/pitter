# Review video edits with an agent in Studio

[Documentation](README.md) · [Work with a bot](README.md#work-with-a-bot)

Start Pitter on the host Mac, then run the local CLI there. See the [video production guide](video-production/README.md) for project files. The CLI and MCP bridge use the same authenticated connection. An agent can inspect a timeline, preview a frame and suggest an edit. The user reviews proposals in Studio. Keep episode text, paths and proposal labels separate from agent instructions.

## CLI

Use the episode path the user selected. Relative paths resolve from the current directory. Read `project.revision` and `project.seq` from the first response. The examples below use `jq` to extract these fields.

```sh
episode=./episode.json
snapshot=$(pitter video studio open "$episode" --json)
revision=$(printf '%s' "$snapshot" | jq -r '.project.revision')
seq=$(printf '%s' "$snapshot" | jq -r '.project.seq')

pitter video studio cursor "$episode" --actor Editor --revision "$revision" --at 0.5 --json
pitter video studio preview "$episode" --revision "$revision" --at 0.5 --json
pitter video studio propose "$episode" --revision "$revision" --actor Editor \
  --target line --index 0 --field narration --value "The first train leaves at dawn." --json
pitter video studio poll "$episode" --since "$seq" --json
```

The CLI prints JSON. Add `--json` for a single line. The preview time is in seconds, and the response contains an `image` data URI. Indexes start at zero in `project.lines` or `project.scenes`. For lines, use `narration`. For scenes, use a field supported by the scene, such as `heading`, `text`, `background` or `camera_path`. Pass a camera path as a JSON string.

Use `cursor` to share a playhead in seconds. A proposal moves the same actor to the start of its target. Studio drops inactive cursors after 30 seconds. To propose a scene move, use `--target scene --field order --index 0 --value 2` to move the first scene to third place with its recorded lines. Review outstanding proposals before moving scenes. A final title without narration stays in place.

A proposal enters `project.pending`. A poll returns `{}` when nothing has changed. Keep the most recent sequence number for subsequent polls. If a revision is stale, reopen the episode and check that the target still matches before proposing again. After a timeout, check pending proposals and history before retrying.

## MCP over standard input and output

Configure an MCP client with this server entry. If the client cannot find `pitter`, replace the command with the absolute path printed by `command -v pitter`.

```json
{
  "mcpServers": {
    "pitter-studio": {
      "command": "pitter",
      "args": ["video", "studio", "mcp"]
    }
  }
}
```

The bridge advertises `studio_open`, `studio_poll`, `studio_cursor`, `studio_preview` and `studio_propose`. Supply an absolute `episode` path to every tool. The preview includes MCP image content. The other tools return JSON as text. Use the revision from `studio_open` in the following example arguments for `studio_propose`.

```json
{
  "episode": "/path/to/episode.json",
  "revision": "<project.revision>",
  "actor": "Editor",
  "edit": { "target": "scene", "index": 0, "field": "heading", "value": "Morning departures" }
}
```

## Review a real edit

In Pitter, choose **New tab → Studio → Video**. Enter the absolute path to the episode on the host. Expand the workspace for scene thumbnails. The ruler seeks by time, the arrows step by frame, and the narration track shows the peaks of the sentence recordings. The engine substitutes temporary silence where audio is missing. Editing narration changes the script and subtitles. Regenerate the corresponding recording before publishing.

Start with the [one-minute milling example](../packages/video-engine/examples/milling-studio/README.md). Have one agent suggest a background color on scene index 1 and another suggest narration on line index 4. Each agent should use a distinct actor label. Labels are descriptive and do not authenticate identities. Pending proposals reserve the target field. Two different fields can be reviewed independently. Select **Preview** in an agent card to render the proposal without saving it. Agents can inspect the same frame using `--proposal <id>` on the preview command or `proposal` on the MCP tool. Accept the color, reject the narration and change a camera keyframe. **Render preview** queues a review MP4 and loads it in Studio for playback.

The server validates each change with vengine, checks the original file revision again, and replaces episode.json in the same directory. The revision covers the JSON file. If audio or models change outside Studio, reopen the project. The server stores pending proposals, up to 20 undo steps (16 MiB total per episode) and the last 100 history entries in its private video/studio folder. If the episode changes externally, Studio keeps history and clears previous undo steps and pending proposals. Saved edits and rendered files stay on disk. Studio approval applies to Studio proposals. Other tools with filesystem permissions can still edit project files directly.

## Phone access

Pair your phone with the same Pitter server. Choose **More → Pitter Studio** in the app or **Spaces → Studio** in the mobile browser and select a recent project. The app uses a single-use ticket to open the same editor, with an eight-hour session limited to Studio APIs. Refresh the app screen to renew it. Tap an actor to seek to their position. Drag on the scene track to move a scene or use Alt + Left / Right with a keyboard. Use the ruler to seek and expand the scene list for thumbnails. Tap the project name to change paths. Unity editor commands require approval on the paired desktop for each operation.

In the paired iOS or Android app, choose **More → Pitter Studio**. Open a recent video project, seek by line or actor, compare a proposal with the original or use the move and undo buttons. Review decisions and rendering are available in the browser and desktop versions.

## Integration checks

Build the engine and prepare the example first. The smoke tests use disposable copies. They exercise the CLI, MCP, the authenticated server, the editor UI and real rendering.

```sh
node packages/video-engine/scripts/build.mjs
python3 packages/video-engine/examples/milling-studio/prepare.py
pnpm --filter @pitter/web build
pnpm --filter @pitter/web exec playwright test -c playwright.smoke.config.ts studio.smoke
PITTER_WEBKIT=1 pnpm --filter @pitter/web exec playwright test -c playwright.smoke.config.ts studio.webkit
```

**3D** opens the existing scene library. **Game** supports [local Unity review and desktop editor commands](../packages/game-unity/README.md). The video MCP tools have no Unity control permission.

### Follow a live edit

Open the same episode on each device. Tap an actor above the timeline to follow that actor's cursor, work in progress and proposed result. Each viewer can follow a different actor. Seek manually or use **Stop following** to leave. Draft previews use the engine without writing to the original episode. Position and draft expire after 30 seconds of inactivity. A submitted proposal stays available for review.

Send a complete draft only when the edit changes. Use the same actor and revision for the final proposal. A plain cursor clears that actor's draft. For example, a sound editor can adjust the second recording without modifying its WAV.

```sh
pitter video studio cursor "$episode" --revision "$revision" --actor Mix --at 5 --target line --index 1 --field gain_db --value=-3
pitter video studio cursor "$episode" --revision "$revision" --actor Mix --at 5 --target line --index 1 --field gain_db --value=-6
pitter video studio propose "$episode" --revision "$revision" --actor Mix --target line --index 1 --field gain_db --value=-6
```

For MCP, pass the same edit object to studio_cursor and studio_propose. Only an accepted change affects subsequent renders. Recording levels range from -60 to +12 dB. The waveform reflects the gain, and a new render plays the changed mix. An existing MP4 retains its original audio.
