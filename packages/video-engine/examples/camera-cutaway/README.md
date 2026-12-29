# Render a camera cutaway

[Documentation](../../../../docs/README.md) · [Video engine](../../README.md)

The lens moves away from the body as the view approaches the blue sensor. The lens returns during the last sentence. The model illustrates the optical axis and sensor position. Its dimensions, lock, and removal sequence are illustrative.

## Render a review copy

Run the commands from the repository root. The example was tested with Sculta 0.4.7, FFmpeg, FFprobe, Python 3.11 or later, a Korean transcription model, and the speaker verification tools. Set up the development CLI and the [Windows worker](../../scripts/worker/README.md). Set `DEVICE_ID` and `TREE_ID` to the selected GPU host and worktree IDs.

```sh
set -e
node packages/video-engine/scripts/build.mjs
v="$PWD/packages/video-engine/out/bin/vengine"
example="$PWD/packages/video-engine/examples/camera-cutaway"
work=$(mktemp -d)
film="$work/film"
node "$example/create.mjs" "$film"
pnpm exec tsx packages/cli/src/main.ts video remote "$example/voice.json" \
  --host "$DEVICE_ID" --worktree "$TREE_ID" --out "$work/master.wav" --json > "$work/receipt.json"
"$v" narration split "$work/master.wav" "$film/episode.json"
"$v" check "$film/episode.json" --deep --themes "$work" --json
"$v" render "$film/episode.json" --themes "$work"
python3 "$example/verify.py" "$film" --retime "$v"
```

If the same voice is available locally, skip remote synthesis and split the local WAV. The example adds 0.55 seconds before a 13.60-second recording and 0.85 seconds after it. A replacement recording changes the duration. Listen to it and adjust the script or padding before repeating the 15-second check. If splitting exits with code 3, compare the affected recordings with their transcripts.

## Edit and verify the scene

- The model in `camera.sculta` uses millimeters. Positive X points toward the lens. Thirteen body parts stay fixed while eight lens parts move together by 96 mm. The generator checks the joint and stops if the lens path intersects a fixed part's bounding box.
- The lens detaches in sentence two. The view moves toward the sensor in sentence three. The lens returns in sentence five. In `create.mjs`, both `assembly` and `camera_path` use sentence times. Inspect the detached lens and the closest view of the sensor.
- `verify.py` checks 450 frames, the text and timing of five subtitles, audio duration, text bounds, and render hashes. With `--retime`, it adds half a second after sentence one in a temporary copy and renders 465 frames. It checks that the midpoint of each movement shifts by 15 frames. The original files stay intact.
