# Milling in Pitter Studio

[Documentation](../../../../docs/README.md) · [Video engine](../../README.md)

This one-minute example covers milling, drilling, and a cross section of the finished bracket. It uses the model from `../milling` and twelve Korean narration clips. Each clip occupies five seconds. The camera and tool keyframes use fractions of a ten-second scene.

After building vengine from the repository root, run these commands on macOS with FFmpeg and the Korean Yuna voice installed.

```sh
cd packages/video-engine/examples/milling-studio
python3 prepare.py
V=../../out/bin/vengine
"$V" check episode.json --deep
"$V" frame episode.json --at 18 --out out-frame.png
"$V" render episode.json --no-page-numbers --stills preview
```

Open `episode.json` in Studio after preparation. The command-line render writes `out.mp4`, `out.srt`, the audio mix, the narration track and the render log beside it. The generated assets stay local.

Use `python3 prepare.py --silent` to prepare the same timeline without speech. Both modes replace the example's local model and audio clips. After editing narration, run preparation again. If a line exceeds its five-second slot, shorten it before regenerating the clips.
