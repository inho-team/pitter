# Rain at the bus stop

[Documentation](../../../../docs/README.md) · [Video engine](../../README.md)

This is an editable Korean dialogue test with two siblings, six lines and five shots. The scene cuts to the listener. It does not generate speech-driven mouths. Use a fresh copy of this directory, a matching Pitter server and CLI, FFmpeg and the [Windows worker](../../scripts/worker/README.md). The commands below use the selected worker's device UUID and Windows worktree ID. They write local test files only.

## Choose the shots

```sh
gpu() { pitter video remote "$@" --host "$DEVICE_ID" --worktree "$TREE_ID" --json; }
gpu umbrella-reference.json --out umbrella.png
gpu couple-reference.json --out couple.png
```

Inspect both images. The opening should show one umbrella. The last shot should show two parents together. The motion requests contain the reference key and PNG checksum from the test run. If the images differ, put the key and checksum of each accepted image in the corresponding motion request. The worker rejects mismatches.

```sh
gpu umbrella-motion.json --out umbrella.mp4
gpu couple-motion.json --out parents.mp4
gpu woman.json --out woman.mp4
gpu man.json --out man.mp4
ffmpeg -nostdin -i umbrella.mp4 -an -vf 'setpts=1.24*PTS,fps=30' -c:v libx264 -crf 15 umbrella-long.mp4
ffmpeg -nostdin -i woman.mp4 -an -vf hflip -c:v libx264 -crf 15 reverse.mp4
pitter video storyboard story.json --out edit --cast cast.json
pitter video production edit/episode.json
```

The opening runs slower to cover both lines. The sister's shot is mirrored to make the siblings face opposite directions. Check direction and shot length on new generations. Keep the source shots. Each scene in edit has its own copy, even when two trims share a source.

## Record the two roles

```sh
gpu sister.json --episode edit/episode.json --speaker sp01 --out sister.wav
gpu brother.json --episode edit/episode.json --speaker sp02 --out brother.wav
pitter video split edit/episode.json --take sister.wav --speaker sp01 --wait
pitter video split edit/episode.json --take brother.wav --speaker sp02 --wait
pitter video check edit/episode.json --deep
pitter video render edit/episode.json --wait
```

The split commands replace that role's recordings in edit/audio. Use a separate copy for retakes. Listen to any flagged words, compare the whole take and adjust trims for any held frames. The clip times in cast.json are for the measured example. A new seed, model or reading may change them. Rights are unverified for publication.

Run `python3.12 verify.py edit/out.mp4` with FFprobe on PATH. This checks the six speaker tags and SRT boundaries, audio format, available trim lengths, stream durations, frame count and movie checksum. It assumes the timing settings of this example and the default audio directory. Review pronunciation, lighting and eye lines separately.

## Replace just the brother's fourth line

Use the same preset file and role as the original recording. The line option selects only the spoken text for n04. For pronunciation edits, place a spoken override in voices.json beside the episode. Keep a copy of the original settings. The following example assumes both roles have already been split.

```sh
gpu brother.json --episode edit/episode.json --speaker sp02 --line n04 --out new-n04.wav
pitter video patch edit/episode.json --line n04 --speaker sp02 --take new-n04.wav --wait --json
```

The patch command creates a new audio folder next to the episode. Use the returned job.audioDir for both `video check --deep --audio` and `video render --audio`. Use it as the next patch's `--audio` to keep earlier edits. The job exposes n04.wav and previous.n04.wav for comparison in Videos. The other recordings and their word times are copied unchanged. A failed voice comparison discards the staging folder. A warning or too little material for comparison requires listening to the join before approving the cut. A high transcript score alone cannot establish that the same actor seems to be speaking.

## Speech-driven dialogue

This variant uses three close-ups from the same script. The active speaker faces the listener. The first and last shots use the same fictional woman on screen left looking right (C01.jpg). The middle shot uses a fictional man on screen right looking left (C02.jpg). Use licensed or original portraits with a visible mouth, matching background and lighting. Keep the images private. Stage both JPEGs on the Windows worker using the [portrait instructions](../../scripts/worker/README.md#drive-an-original-character-with-a-korean-voice-take). The test portraits and media are not bundled.

Work in a fresh copy of this example containing those JPEGs. Use the gpu function above. The dialogue script uses the unchanged story.json and the two speech presets. The spoken override changes only the pacing of n04.

```sh
pitter video storyboard story.json --out script
printf '%s\n' '{"n04":{"spoken":"우리, 데리러… 나오셨나 봐."}}' > script/voices.json
gpu sister.json --episode script/episode.json --speaker sp01 --line n03 --out n03.wav > n03-voice.json
gpu drama-brother.json --episode script/episode.json --speaker sp02 --line n04 --out n04.wav > n04-voice.json
gpu sister.json --episode script/episode.json --speaker sp01 --line n05 --out n05.wav > n05-voice.json
```

Listen before generating motion. Each WAV must be at most 81/16 seconds. For a replacement preset save the JSON as n03-style.json (or the corresponding line ID) and use that file in the speech command. Keep original takes in a separate folder.

```sh
for line in n03 n04 n05; do
  python3 drama.py . --shot "$line" || exit 1
  gpu "$line.json" --out "$line.mp4" > "$line-result.json" || exit 1
done
python3 drama.py . --edit cut1
pitter video check cut1/episode.json --deep
pitter video render cut1/episode.json --wait
```

To retake just one shot, copy the inputs and receipts to a fresh directory. Move the old shot request, MP4 and result receipt for that line aside. Recreate only that request and clip. Use a new seed for a second performance with the same audio. Assemble to a new directory. The assembler verifies the speech request, WAV, portrait, clip request and MP4 hashes, and checks the silent video frame count. It does not verify subjective quality. The optional `--trim-n03 1.9` cuts audio and picture together at 1.9 seconds for the original test take with an extra trailing sound. Do not apply it to a different take without listening.

Run `python3 verify.py cut1/out.mp4 --dialogue` for the three-shot cut. For the original six-line animation, omit `--dialogue`. When checking an alternate audio directory from a patch, pass `--audio path/to/patch-folder` so the verifier uses the same take as the renderer.

### Direct and align a specific performance

Use `python3 drama.py . --shot n04 --steady` in a new take folder to try restrained motion with preroll and 20 sampling steps. This keeps the reference image, speech, duration and seed fixed. For a matching pair, use `--calm` on both n03 and n05. Those two requests share a fixed direction and seed while using their own dialogue recordings. Review the new clip before selecting it. A steadier prompt can still produce unexpected gestures. The [performance checks](../../scripts/dialogue-qa/README.md) compare the source shots and the rendered cut.

To adjust the picture only, create a sync.json keyed by the selected line. Copy video and audio from the performance report of that exact clip. This example moves a visible mouth closure at 0.41 seconds to 0.30 seconds on the voice timeline. Select anchors by inspecting the actual take.

```json
{
  "n04": {
    "video": "<SHA-256 of n04.mp4>",
    "audio": "<SHA-256 of n04.wav>",
    "points": [[0.30, 0.41], [0.60, 0.72], [1.12, 1.14], [1.30, 1.30]]
  }
}
```

Run `python3 drama.py . --edit aligned --sync sync.json`, then check and render aligned/episode.json. Every point is [scene time, video time from the trim start] in seconds. The footage renderer linearly interpolates playback time between anchors while keeping both endpoints fixed. It selects existing frames. The scene clock, sound and captions stay unchanged. Use at most 64 increasing interior points, up to 125 ms offset and speed between 2/3 and 1.5. Embedded clip audio cannot be used with this adjustment. An excessive correction calls for a new performance.

The assembler pins the clip and single-line WAV hashes in the generated scene. Changing a recording, including a same-length replacement, requires a matching new shot and a fresh timing review. Do not reuse timing anchors on trimmed audio.

## Higher resolution and Korean articulation

In a fresh take directory, use `--high` with `--shot` for 768×432 at 16 fps. For example, use `python3 drama.py . --shot n03 --calm --high` and the same options for n05. Use `--steady --high` for n04. The worker and CLI both enforce a maximum of 49 frames in this mode. Keep the WAVs, portraits and receipts together. Assembly checks decoded dimensions alongside frame count and hashes.

The [local review procedure](../../scripts/dialogue-qa/README.md#korean-dialogue-and-selective-face-detail) uses readings.json for this script. Verify the actual pronunciation when changing voices. Apply reviewed picture timing to the native clips, then restore them before rendering. Compare against the same native take without timing adjustments or restoration.
