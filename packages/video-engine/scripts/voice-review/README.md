# Compare Korean narration takes

[Documentation](../../../../docs/README.md) · [Video engine](../../README.md)

Compare two installed macOS voices with Sohee on a registered PC using the same script. Run the commands from the repository root. Prepare Python 3.10 or later, FFmpeg, `whisper-cli`, the engine's Whisper model, and the cached `uv` dependencies and model for speaker verification. Set `HOST` and `WORKTREE` to the remote GPU computer and worktree IDs.

## Prepare a blind comparison

```bash
set -e
d=$(mktemp -d)
a="$PWD/packages/video-engine/scripts/voice-review"
v="$PWD/packages/video-engine/out/bin/vengine"
python3 -B "$a/prepare.py" "$d"
pnpm exec tsx packages/server/scripts/voice-benchmark.ts "$d/mac" Yuna 'Flo (한국어(한국))' --spoken
for i in 0 1; do
  src=$(node -p "require('$d/mac/results.json').summary[$i].audioDir")
  python3 -B "$a/audit.py" "$src" "$d/mac$i.json"
done
for g in numbers names sounds long emotion dialogue; do
  p="$d/$g"
  pnpm exec tsx packages/cli/src/main.ts video remote --host "$HOST" --worktree "$WORKTREE" --json "$p/request.json" --out "$p/master.wav" > "$p/receipt.json"
  "$v" narration split "$p/master.wav" "$p/episode.json" || { code=$?; test "$code" = 3 || exit "$code"; }
done
python3 -B "$a/audit.py" "$d" "$d/sohee.json" --remote
python3 -B "$a/compare.py" "$d"
python3 -B "$a/blind.py" "$d"
open "$d/blind/index.html"
```

Keep failed cases for comparison. Exit code 3 means that some sentences have low alignment scores even though the files exist. The `compare.py` script checks independent transcripts for four or more characters spilling over from a neighboring sentence. A match after removing spaces and common punctuation cannot establish correct pronunciation.

Give reviewers only the `blind` folder. Each clip uses constant gain to reach −23 LUFS. Generation stops if a source hash changes, loudness differs by more than 0.5 LU, or true peak exceeds −1 dBTP. Use a new output path after correcting a failure.

Download the ratings JSON because browsers can discard local-file storage. Match its `session` to `key.json`, then read ratings by the keys in `clips`. Review original recordings before approving release.

## Correct a spoken amount

If the displayed line is “구독료는 한 달에 12,900원입니다.” but transcription reports “달에만 2,900원”, set only that line's `spoken` field in `voices.json` to “구독료는 한 달에 일만 이천구백 원입니다.” Listen to the result. For remote synthesis, omit `text` in the speech request and pass `--episode` and `--line`. Add `--speaker` for dialogue. Use `video patch` on a separate copy and compare it with the original. Report changed wording separately and exclude it from the original comparison.

## Prioritize listening and summarize ratings

Set `d` to the comparison directory containing `key.json` and `blind`. The tool checks transcripts and recording hashes, then adds a review page for the same session. It selects number mismatches, transcript differences in at least two candidates, and speaker consistency warnings. Reviewers see all three candidates without seeing which triggered the warning.

```bash
python3 -B "$a/listening.py" "$d" --out "$d/blind/priority.html"
open "$d/blind/priority.html"
```

Clear the filter to review every sentence. Either page exports all ratings entered. Listen to the rest of each group to judge consistency. Set `RATINGS` to the downloaded file.

```bash
python3 -B "$a/listening.py" "$d" --ratings "$RATINGS" --out "$d/listener-1.json"
```

Averages and category counts include only sentences with naturalness, consistency, and misreading ratings for all three candidates. The tool counts undecided misreadings separately. The `review` field retains notes and suspected errors for incomplete comparisons. Keep separate files for each reviewer. A selected subset only measures the sentences heard.

## Compare short dialogue retakes

Check the original Sohee script and recording hash. For each retake with identical wording, place the matching request JSON and CLI response ending in `-receipt.json` beside the WAV. Set `t` to the retake folder. The tool substitutes one candidate at a time and rechecks speaker consistency across 30 sentences. It leaves recordings and ratings intact.

```bash
python3 -B "$a/retakes.py" "$d" dialogue-2 "$t/single.wav" "$t/acting.wav" --out "$t/compare.json"
```

Read `voice.verdict` for the individual sentence. Clips shorter than 1.5 seconds receive `UNMEASURED`. The `overall` field covers other sentences too. The automatic transcript comparison in `match` can differ from a listener's judgment.
