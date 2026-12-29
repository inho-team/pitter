# Render the painted cube puzzle

[Documentation](../../../../docs/README.md) · [Video engine](../../README.md)

How many pieces of a painted cube have no paint after cutting? The full episode starts with three divisions per edge and distinguishes corners, edges, face centers, and interior pieces. It repeats the calculation for four and five divisions and checks the general formula. The short gives the count and asks where the pieces are.

## Render on macOS

Run the commands from the repository root. Install the Yuna voice, FFmpeg, FFprobe, the engine's Korean transcription model, and the speaker verification tools. The generator creates the GLB and scenes. Node names use `a`, `b`, and `c` for the negative side, interior, and positive side of each axis. The generator checks the piece counts and the sum of painted faces.

```sh
set -e
node packages/video-engine/scripts/build.mjs
v="$PWD/packages/video-engine/out/bin/vengine"
example="$PWD/packages/video-engine/examples/painted-cube"
work=$(mktemp -d)
film="$work/film"
node "$example/create.mjs" "$film"
say -v Yuna -r 142 -o "$work/master.aiff" -f "$example/script.txt"
ffmpeg -v error -i "$work/master.aiff" -ar 48000 -ac 1 -c:a pcm_s16le -bitexact "$work/master.wav"
"$v" narration split "$work/master.wav" "$film/episode.json" || test "$?" = 3
"$v" shorts "$film/episode.json" --from n01 --to n07 --out "$film/short/episode.json"
for dir in "$film" "$film/short"; do
  "$v" check "$dir/episode.json" --deep --themes "$work" --json
  "$v" render "$dir/episode.json" --themes "$work" --out "$dir/out.mp4"
done
node "$example/verify.mjs" "$film"
```

## Review both versions

Exit code 3 means the split produced files with low alignment scores. Compare `audio/split.json` with the flagged WAV files. Keep both folders together because the vertical edit references audio and models in its parent folder.

Enable `screen_space` on the title's `text` to position it across the vertical frame. Other coordinates use the original virtual canvas. In vertical `model3d` scenes, subtitles center at 80% of the frame height. Check for overlapping captions. Adjust off-center subjects and cameras that reach their field-of-view limits.

The verifier compares video hashes, frame rates, audio duration differences, SRT text, the script, and logged text bounds. Review pronunciation, spoken numbers, eye movement, and framing in both renders.
