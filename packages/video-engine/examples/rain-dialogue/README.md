# Rain at the bus stop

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
