# Video engine (vengine)

[Documentation](../../docs/README.md) · [Implementation references](../../docs/README.md#implementation-references)

The Pitter server runs `vengine` to render an MP4, SRT subtitles, and audio tracks. Supply a scene file (`episode.json`) and one narration WAV per sentence. See [source and license notices](NOTICE.md).

## Export an edit list

Run `vengine interchange edit.json` in the project folder with ffprobe on PATH.
For Premiere Pro and Resolve, import the resulting FCP 7 XML (xmeml v4) and
each SRT track. For Final Cut Pro use `--format fcpxml` (1.10). The command
prints JSON with the actual project filename, subtitle filenames and notes.
Existing files are never overwritten. Keep the original media in place.
The XML contains absolute local file URLs, so inspect paths before sharing.

```json
{
  "fps": { "num": 30000, "den": 1001 },
  "clips": [
    { "file": "intro.mov", "durationUs": 5005000 },
    { "file": "take.mov", "inUs": 1001000, "durationUs": 3003000, "overlapUs": 166833 }
  ],
  "subtitles": [[{ "startUs": 0, "endUs": 1001000, "text": "Opening" }]]
}
```

Use a separate edit list for source clips, with integer microseconds and
subtitle times on the final sequence. Files must be inside the edit list's
folder with matching dimensions and frame rates (integer or 24000, 30000
or 60000 over 1001), and at most one mono or stereo stream. Sequences and
sources are limited to one day. The cut falls halfway through the incoming
overlap, rounded up to the next frame. Reapply dissolves after import.
List any processing under `effects` on the project or a clip. The exporter
returns reminders for `normalize`, `mute` and `letterbox`. Other effects
require an MP4 render.

### CMX 3600 and OpenTimelineIO

Use `--format edl` or `--format otio` with the same edit list. The export
retains local media names and OTIO file URLs. Check paths before sharing.
Each clip can add a display `name`, a `transition` note and a positive
`speed` from 0.01 through 100. Keep `durationUs` in playback time. A second
at speed 2 consumes two seconds of source. Speed changes become M2 lines
in EDL and LinearTimeWarp effects in OTIO.

Each edit links its picture and available sound by default. Set `tracks`
to `V`, `B` (picture and first channel), `A2/V`, `AA/V`, `A`, `A2` or `AA`.
The channels must exist. OTIO records the selection as metadata on the
linked media and inserts gaps for omitted tracks. Check channel routing
after import. Reapply transitions and processing in the editor.

EDL assigns an eight-character reel per source, supports at most 999
events and requires one timecode mode and frame rates below 100.
For timeline comments, use OTIO and include a top-level array such as
`"markers": [{"atUs": 500000, "comment": "Check timing"}]`.

## Align edits to beats

Run `vengine audio beats episode.json --out beats.json` to analyze the WAV in
`audio.bgm.file`. The audio must match the configured playback span within
10 ms. Use `--wav path.wav` to analyze a standalone track instead. The detector
uses 5 ms energy rises, a steady 60–180 BPM pulse and groups of four beats.
It reuses a matching SHA-256 result in the output file. Silence, weak timing,
or a duration mismatch produces a warning and JSON `null`. Use WAVs between
2 seconds and 4 hours long. No audio leaves the machine.

Set `"beat_grid": {"bpm": 120, "offset": 0.1}` in the episode to use a grid.
Offset is the first beat in episode seconds. For an analyzed track add
`offset_ms / 1000` to the track start. Analysis alone does not change rendering.
Beat numbers start at one. With this grid `"b12"` means 5.6 seconds and
`"b12+0.25"` means 5.85 seconds. The beat and adjusted time must both fit
the episode.

Use `{"at": 0.68, "snap": "beat"}` on a cut, overlay or camera key to move
only that start to the nearest beat. For any individual time field use
`"until": {"time": 1.14, "snap": "beat"}`. Other times stay unchanged.
`vengine check episode.json --deep --json` lists the signed distance from the
nearest beat in `beat_offsets` and flags differences over 40 ms.

## Build and test

On macOS you need Rust and Homebrew FFmpeg (`brew install ffmpeg`). If FFmpeg is somewhere else, set `FFMPEG_DIR`.

For native builds on other systems, set `FFMPEG_DIR` to an SDK with `include` and `lib` directories or make `libavformat` discoverable through `pkg-config`. For cross-builds, supply the target SDK through `FFMPEG_DIR`.

Each FFmpeg audio decode accepts up to 512 MiB of mono 48 kHz float samples (about 46 minutes) and has a five-minute deadline. Split longer tracks or select a shorter clip range. Exceeding either limit fails the decode instead of silently trimming it.

```sh
node packages/video-engine/scripts/build.mjs   # out/bin/vengine
cd packages/video-engine && CARGO_TARGET_DIR=out/target cargo test --release --locked
```

`pnpm check` does not build this folder. CI runs the Rust tests on macOS and renders the hello example with the packaged engine on Windows.

On Windows x64, install Rust and the Visual Studio C++ build tools. Run `node packages/video-engine/scripts/build.mjs` from the repo root. The build checks the SHA-256 hashes of both FFmpeg archives and puts the engine, replaceable LGPL libraries, ffprobe, standalone GPL ffmpeg and license files in `out/windows`. For a cross-build on macOS, install MinGW-w64, run `rustup target add x86_64-pc-windows-gnu` inside this package and pass `--windows` to the build script.

## Commands

| Command                                 | What it does                                                   |
| --------------------------------------- | -------------------------------------------------------------- |
| `vengine schema [kind] [--json]`        | Fields of `episode.json`, scene kinds and overlays (`overlay`) |
| `vengine check <episode> [--deep] [--json]` | Checks before a render. Exit code 2 when there is a problem |
| `vengine frame <episode> --at <time> --out <png>` | The frame at one time                                |
| `vengine render <episode> [--progress]` | MP4, SRT, WAV and render log. `--no-page-numbers` turns off scene numbers |
| `vengine narration draft <episode>`     | Silent WAVs for checking before the narration exists (`draft/audio`) |
| `vengine narration split <wav> <episode>` | Splits one long recording into sentence WAVs. Exit code 3 when the match is low |
| `vengine data fetch`, `data imagery <episode>` | Source data and satellite image tiles for map scenes    |

Exit codes: 0 success, 1 error, 2 validation failure, 3 low match when splitting.

`render --progress` writes `{"type":"progress","frame":n,"total":N}` to standard error at most once a second.

## Audio beds and cues

Set `audio.bgm` to one repeating bed and `audio.ambience` to an array of beds.
Each takes `file`, `from`, `to`, `rights` and optional `gain_db`. Set `duck_db`
to the attenuation during narration (for example, -12). Leave it at zero for
constant room tone. The defaults for `attack_s` and `release_s` are 0.15 and 0.4.
Both `fade_in_s` and `fade_out_s` default to one second. Set `crossfade_s` to
overlap the end of each loop with the next start, capped at half the source.
Durations are nonnegative seconds. Zero disables a fade or makes ducking immediate.

For a one-shot cue use an `audio.sfx` entry such as
`{"file":"click.wav","at":"n01.start+0.2","rights":"CC0"}`. Cues and beds use
the same sentence and word timing references as the visuals. The mixer converts
inputs to 48 kHz mono before the encoder normalizes loudness.

Supply publishable `author` and `source` fields alongside `rights` on each bed
and cue. Rendering writes distinct credit lines to `<movie>.audio-credits.txt`
beside the movie, using the asset filename without its directory. The sidecar
uses the episode metadata. It does not infer licenses from the recordings.

## Word edits

Run `vengine narration transcript <recording.wav> <media-id> <request.json>`. It prints JSON. Only the index action writes a file, `transcripts/<media-id>.json` beside the recording. Use a unique media ID made of ASCII letters, digits, underscores and hyphens. The WAV and episode stay unchanged.

Start with timed words in seconds. For example, for a recording at least one second long, use

```json
{
  "action": "index",
  "modelKey": "local",
  "requestedLanguage": "en",
  "words": [
    {"text": "We", "start": 0.05, "end": 0.2},
    {"text": "left.", "start": 0.3, "end": 0.7}
  ]
}
```

Pass the returned `transcriptId` as `expectedId` on every subsequent request. This is the first 12 lowercase hex digits of SHA-256 over the compact serialized model key, requested language and words. Reindex after a recording changes. Size and modification time are checked separately.

- `{"action":"outline","expectedId":"…","fromSec":0}` returns sentences with playback times in microseconds, a clip index, and half-open source word indices. Follow `nextFromSec` until null, keeping the same clips. A page fits in 40,000 UTF-8 bytes.
- `{"action":"retakes","expectedId":"…"}` suggests earlier occurrences of consecutive repeated phrases. Review suggestions before cutting.
- `{"action":"cut","expectedId":"…","clip":0,"ranges":[[0,1]]}` proposes one edit. Ranges are zero-based and exclude the end word. Edges move to quiet gaps in the WAV when available. Fragments shorter than 50 ms are dropped.
- Supply `clips` to outline or cut to use an edited timeline. Each entry has `startUs` and `endUs` in the source recording. The default is one clip covering the recording. For undo, send `action` set to `undo`, the same `expectedId`, the current `clips` and the whole cut response as `edit`. Only an unchanged result can be undone.

## Examples

- [Render a camera cutaway](examples/camera-cutaway/README.md) or [compare horizontal and vertical puzzle edits](examples/painted-cube/README.md).
- [Inspect a milling sequence](examples/milling-studio/README.md) or [edit a dialogue scene](examples/rain-dialogue/README.md).
- [Set up a Windows worker](scripts/worker/README.md), [compare narration takes](scripts/voice-review/README.md), or [review dialogue timing](scripts/dialogue-qa/README.md).

```sh
V=packages/video-engine/out/bin/vengine
cp -R packages/video-engine/examples/hello /tmp/hello
$V narration draft /tmp/hello/episode.json
$V check /tmp/hello/episode.json --audio /tmp/hello/draft/audio --deep
$V render /tmp/hello/episode.json --audio /tmp/hello/draft/audio
```

An example that machines stock step by step is in `examples/milling`.

A 3D scene is in `examples/model3d`. `bracket.glb` was made from `bracket.sculta`. Make it again when you change the model (Sculta 0.4.7).

```sh
cd packages/video-engine/examples/model3d
sculta eval --unit mm --scene --strict --out bracket.glb bracket.sculta
```

## Themes and fonts

With `--themes <folder>`, `<channel>.toml` in that folder is used as the theme. Otherwise the built-in theme ([default.toml](crates/vengine-core/themes/default.toml)) is used. The theme file format is in `crates/vengine-core/src/theme.rs`.

The font is Pretendard from `~/Library/Fonts`; without it, text is drawn with the system's AppleSDGothicNeo.

## Requirements

| Used by           | Requirement                                                               |
| ----------------- | ------------------------------------------------------------------------- |
| All commands      | `ffmpeg` (on PATH) and the FFmpeg libraries                               |
| `map` scenes      | `vengine data fetch` (cached in `~/.cache/video-engine`; change it with `VENGINE_CACHE_DIR`) |
| `model3d` scenes  | A GPU (Metal). Provide models as GLB. Rendering does not need the Sculta they were made with |
| `narration split` | whisper-cli and its model, `uv`, the speaker model (`scripts/setup-voice.sh`) |

For word timing, set `WHISPER_BIN` to the path of the whisper.cpp executable to use a specific build. A nonempty setting takes precedence, even if it fails. Set `WHISPER_MODEL` separately for the model file.
When run directly, the transcription step looks for `whisper-cli` and `ffmpeg` on PATH first. On macOS it also checks `/opt/homebrew/bin`, then `/usr/local/bin` and `~/.local/bin`. Other Unix systems check the last two folders. On Windows, add the tools to PATH.

## Structure

See [production modules](crates/vengine-core/README.md), [scene crates](crates/scenes/README.md), and [render caching](crates/vengine-render/README.md) for implementation details.

| Crate                                                      | What it does                                        |
| ---------------------------------------------------------- | --------------------------------------------------- |
| `vengine-core`, `-error`, `-audio`, `-encode`, `-policy`   | Scene model and validation, timeline, effects, audio, encoding |
| `vengine-text`, `-image`, `-overlay`                       | Korean text, image loading, subtitles and scene numbers |
| `crates/scenes/*`                                          | Drawing for each scene kind ([README](crates/scenes/README.md)) |
| `vengine-3d`                                               | `model3d` scenes: GLB loading, part, stage and camera movement, GPU rendering |
| `vengine-narration`                                        | Splitting and aligning sentence WAVs, speaker check |
| `vengine-render`                                           | Scene registry, schema, validation, rendering, checks before a render |
| `vengine-cli`                                              | The `vengine` executable                            |

For a new scene kind, define a `KindDef` in its crate and add one line to `kinds()` in `vengine-render/src/registry.rs`.

## Rendering a fictional Gangnam boulevard

The `cinematic` scene in the [example episode](examples/cinematic/episode.json) uses Cycles in Blender 5.3. The city generator is part of the engine. Blender is looked up in this order: the `BLENDER` environment variable, the default app path `/Applications/Blender.app/Contents/MacOS/Blender`, then `blender` on PATH. Other scenes do not need Blender.

The engine waits up to 120 seconds for each frame, including Blender startup on the first frame. Set `VENGINE_BLENDER_TIMEOUT_SECS` to a positive integer to allow more time for slow renders. A timeout stops Blender and discards the session. The next request starts a new session. A failed frame cache write returns an error to the caller.

```sh
cd packages/video-engine
out/bin/vengine schema cinematic
ep=examples/cinematic/episode.json
audio=examples/cinematic/draft/audio
out/bin/vengine narration draft "$ep"
out/bin/vengine check "$ep" --audio "$audio" --deep
out/bin/vengine frame "$ep" --audio "$audio" --at 1 --out out/city.png
out/bin/vengine render "$ep" --audio "$audio" --progress --out out/city.mp4
```

`check --deep` checks the scene settings. Blender starts at the first frame. With `quality` set to `draft`, buildings are drawn simply with 4 samples; with `cinematic`, facades and rooftops are drawn in more detail with 24 samples. No real geographic data is used. Cars drive at a constant speed per lane and pedestrians move on the sidewalks. Signals and lane changes are not simulated.

Restarting a render reuses the PNGs stored in `$VENGINE_CACHE_DIR/cinematic` (default `~/.cache/video-engine/cinematic`). They are drawn again when the settings, resolution, scene length or generator code changes. The cache has no automatic size limit, so check free space before a long video.

## Derive a vertical episode

Use `pitter video shorts` with the running Pitter server, or use the local executable directly.
Both commands select an inclusive range of sentence IDs. The output must be a new JSON file.
Relative paths keep pointing at the full episode's audio and assets. Keep those files with the project.

```sh
vengine shorts episode.json --from n02 --to n03 --out short/episode.json --audio draft/audio
vengine check short/episode.json --deep
vengine render short/episode.json
```

The engine trims cuts, overlays and audio cues to the selection, clears the lead-in and outro,
and switches to 9:16. Preview the result to check vertical framing. Omit `--audio` to inherit
the source audio directory. Draft WAVs are silent.

## Optional private production tools

For authorized maintainers with Python 3.12, Git LFS, Cargo and FFmpeg, the following commands install
the production engine, catalog, channel themes, planning, review and publishing tools from the
revision in NOTICE.md. Run from the project root. The source repository is needed only at install time.
Use a trusted clone with its Git LFS files available. Local changes, episode folders and credentials
are excluded. The installer refuses to overwrite an existing installation.

```sh
tool=packages/video-engine/scripts/production.py
python3.12 "$tool" install /path/to/private/clone
python3.12 "$tool" build
python3.12 "$tool" engine schema
python3.12 "$tool" pipeline --help
python3.12 "$tool" v3d --help
```

Use `build --model3d` for the native CAD and physics features. They require OpenCASCADE and the
openNURBS build described in `out/production/engine/samples/model3d/setup-macos.sh`.
The separate v3d tool needs its own Python environment. Follow the installed channel guidelines,
approval steps and optional tool requirements in `out/production/AGENTS.md` and `skills/video-pipeline/SKILL.md`.
Keep work outside the ignored `out/production` installation and provide credentials only at runtime.
Desktop builds include only the standard engine executable. No account setup or publication runs during installation.

### Korean 3D review example

From the repository root, create a new working folder with the milling model and an editable script. The speech step requires a running Pitter app with local macOS speech and FFmpeg.

```sh
node packages/video-engine/examples/bracket-story/create.mjs "$HOME/bracket-story"
cd "$HOME/bracket-story"
pitter video production episode.json
pitter video synthesize episode.json --voice Yuna --rate 145 --wait --json
```

Use the resulting job.audioDir with `pitter video check episode.json --audio "$TAKE" --deep` and `pitter video render episode.json --audio "$TAKE" --wait` after setting TAKE to that folder. Or listen to the sentences and start the review from the job in Videos. Change the readings in voices.json to correct pronunciations without changing the subtitles. The local .pitter-voice folder holds cached audio and complete takes, including the spoken text. Treat it as private project data.

### Compare two installed Korean voices

From the repository root on macOS, list installed names with `say -v '?'`. Choose an unused destination folder and run:

```sh
pnpm exec tsx packages/server/scripts/voice-benchmark.ts "$HOME/voice-review" Yuna 'Flo (한국어(한국))'
```

Open index.html in the destination folder. It randomizes A/B order per sentence and provides level-normalized listening copies. Save ratings before closing the page. The answer key and elapsed times are in results.json. The reported real-time factor is wall time divided by generated audio duration, including WAV conversion. Speech quality requires listening. Keep the folder private.
