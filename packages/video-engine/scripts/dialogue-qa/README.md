# Review a dialogue take locally

[Documentation](../../../../docs/README.md) · [Video engine](../../README.md)

Run these commands from this directory on a Mac with a current Swift toolchain and Python 3.10+. Use the silent 16 fps S2V source and its matching untrimmed 48 kHz mono WAV before editing. Both files must start at zero. Avoid edited or rotated footage, audio containing music and multi-person shots.

```sh
swiftc landmarks.swift -o /tmp/pitter-mouth
python3 timing.py /tmp/pitter-mouth /path/to/n05.mp4 /path/to/n05.wav > n05-timing.json
python3 -B -m unittest test_timing
```

Vision processes the clip locally. Each frame records its presentation timestamp, the inner lip polygon area divided by squared eye distance, and the RMS level in the corresponding audio window. No facial images or identity embeddings are stored by the tool. A missing or ambiguous face breaks a run of observations.

Use the output to choose passages to replay at normal speed with sound, then step through those frames.

- `review` lists intervals of at least 250 ms with RMS at or above −32 dBFS and measured aperture below 0.005. These are experimental thresholds. A consonant, head turn or tracking error can produce a flag.
- `curve` compares linear audio RMS to mouth opening at offsets from −250 ms to +250 ms in 62.5 ms steps. Positive offsets pair sound with later frames. Only windows with complete tracking at all nine offsets count. Fewer than twelve paired windows or constant signals yield null scores.
- `peak_offset_ms` reports the highest correlation in that range. A low peak, several similar peaks or a peak at the edge of the search range gives little evidence of timing. Even a strong peak cannot establish phoneme accuracy. Never retime a shot or mark it approved from this number. Check speech onset, pauses, rounded vowels and lip closures against the actual Korean dialogue.

Review the first frame and fast motion separately. A clear aperture measurement can coexist with visibly distorted teeth or hands.

## Compare two performances of an original character

Use NumPy, FFmpeg and the Swift tool built above. Keep each candidate in its own folder with its shot JSON, MP4, WAV, both job receipts and the reference JPEG. The scripts below expect the three-shot rain dialogue sample. Run from this directory. The output contains measurements and checksums, so keep it with the private session.

```sh
python3 -B performance.py /tmp/pitter-mouth "$take" n04 > "$take/n04-performance.json"
python3 -B cut.py /tmp/pitter-mouth "$take/edit/out.mp4" > "$take/cut.json"
python3 -B -m unittest
```

The first command checks the portrait, speech request key, audio and clip hashes and examines the native 16 fps shot. The second command checks the rendered movie, episode and mono mix against the render log. Compare cuts with the same mix, captions and shot lengths. Run the example's verify.py separately to check caption content and timing.

- To compare appearance, the tool aligns grayscale patches on the eye line, excludes the mouth and removes uniform brightness and contrast changes. The normalized pixel correlation with the reference is summarized by its median and tenth percentile. The cut report compares all tracked frame pairs of n03 and n05. A blink, lighting, pose or focus change can lower the values. They measure visible continuity and cannot establish identity. Aligned pixels are discarded after analysis.
- Check missing and unaligned frame counts before using a summary. Inspect the worst frame and neighboring frames. Higher change_p95 indicates larger adjacent-frame changes. Hand detection can miss partial, blurred or edge-of-frame hands. Always inspect the moving picture.
- The 30 fps report measures inner lip area divided by squared eye distance. Quiet windows require seven consecutive frames below −42 dBFS, voiced frames use −32 dBFS or higher. Missing windows have null scores. Check mouth closure during rests alongside articulation during speech. A frozen mouth could otherwise appear to improve a pause score.
- Mark actual pause boundaries and consonant closures by ear and frame stepping. Inspect at normal speed after rendering. The reports never generate timing corrections automatically.

## Korean dialogue and selective face detail

These optional offline tools target the three single-person rain dialogue shots. Use macOS, Swift, FFmpeg with libx264, Python 3.11+, NumPy, SciPy, Pillow, PyTorch and Transformers. The sample used Python 3.12, torch 2.11 and transformers 5.5.4. Keep checkpoints outside the repo. Review the model terms for any intended distribution.

- Place config.json, vocab.json and model.safetensors from the [pinned Korean CTC checkpoint](https://huggingface.co/raniczan/wav2vec2-xls-r-300m-korean-english/tree/3bb93c058fd07c71c53636aa178c8e581b45593c) in `~/.cache/video-engine/korean-ctc/3bb93c058fd07c71c53636aa178c8e581b45593c/`.
- Place [realesr-general-x4v3.pth](https://github.com/xinntao/Real-ESRGAN/releases/tag/v0.2.5.0) in `~/.cache/video-engine/restore/`. Both loaders check SHA-256 before inference.

Set take to the absolute directory containing the verified requests, clips and speech. Use new output paths for each run. Recompile the Swift tool for mouth coordinates.

```sh
swiftc landmarks.swift -o /tmp/pitter-mouth
example=../../examples/rain-dialogue
python3 -B "$example/drama.py" "$take" --edit "$take/raw"
python3 -B korean.py "$take/raw/episode.json" --readings "$example/readings.json" --out "$take/phones.json"
for line in n03 n04 n05; do
  python3 -B performance.py /tmp/pitter-mouth "$take" "$line" > "$take/$line-track.json" || exit 1
done
python3 -B fit.py "$take/phones.json" "$take"/n0?-track.json --out "$take/fit.json"
```

The readings are pronunciation hints. The caption text stays unchanged. A constrained CTC path locates jamo peaks on a 20 ms grid. Compare greedy recognition to the recording and review uncertain peaks. A top label with posterior ≥ 0.55 can suggest closure, opening, rounding or spreading. Initial ㅂ, ㅃ and ㅍ use an estimated contact 55 ms before release. Diphthongs target the second vowel. The model does not measure phoneme boundaries directly.

For extra contacts, rerun fit.py with a fresh output and `--contacts contacts.json`. Each entry has the shape `{"n03":{"audio":"<WAV SHA-256>","contacts_ms":[565]}}`. Measure these times relative to the start of that line. They are supplemental observations. The original confidence values stay in the report.

The optimizer searches for a small change in playback speed with fixed endpoints, considering adjacent frames and quiet intervals. Scores are objective values for choosing a candidate. They cannot measure perceptual sync. Inspect each suggested sync object, adjust timing as needed and copy the approved objects into sync.json keyed by line ID. Retake any shot missing a necessary mouth shape.

```sh
python3 -B "$example/drama.py" "$take" --edit "$take/aligned" --sync "$take/sync.json"
python3 -B restore.py /tmp/pitter-mouth "$take/aligned" --out "$take/restored"
python3 -B detail.py /tmp/pitter-mouth "$take/aligned" "$take/restored" > "$take/detail.json"
for cut in raw aligned restored; do
  dir="$take/$cut"
  ../../out/bin/vengine check "$dir/episode.json" --deep || exit 1
  ../../out/bin/vengine render "$dir/episode.json" || exit 1
  python3 -B "$example/verify.py" "$dir/out.mp4" --dialogue || exit 1
  python3 -B cut.py /tmp/pitter-mouth "$dir/out.mp4" --targets "$take/fit.json" > "$dir/qa.json" || exit 1
  for suffix in srt mix.wav narration.wav; do cmp "$take/raw/out.$suffix" "$dir/out.$suffix" || exit 1; done
done
```

Restoration uses a fixed inference crop per shot and a face mask that follows the eyes. The 1080p base receives a bounded local luminance correction, attenuated around the mouth. Check restoration.json for source and result hashes. Inspect the worst frames from detail.json and watch for changing teeth, texture flicker and halos. Higher high-frequency energy can also mean noise. Compare the displayed frame at each speech target across cuts, including closures and the following vowels. A missing sample needs visual review.

## Check short closures and focus on the delivery clock

Pass `--delivery "$take/raw/episode.json"` to fit.py when the edit uses one continuous WAV per shot, zero lead-in and 30 fps. The optimizer uses the frame on screen at each speech target, including the fractional frame offset accumulated from earlier lines. It evaluates every displayed frame starting in a detected pause and weights by frame duration. The report keeps both the target time (ms) and the visible frame start (display_ms), relative to that line. A target before the first displayed frame of its shot cannot be corrected by retiming that shot. Check cut boundaries separately. Keep the default mode for a standalone take without an edit.

After running cut.py for each finished movie, save its output as qa.json alongside out.mp4. Compare the same interval in seconds from the start of each movie. For example:

```sh
python3 -B stability.py /tmp/pitter-mouth "$previous" "$candidate" --window 6.1 6.5 > comparison.json
```

The review checks the movies, captions and mixes against the reports. The mixes, captions and quiet spans must match. Inspect both the median and peak aperture for each pause, then verify the following vowels. The focus check measures a ratio of fine to broad edge energy in tracked eye and lip crops at a common 768×432 scale. Eye shift is displacement of the midpoint between the eyes since the previous frame, divided by eye distance. Larger shifts may explain transient blur. Cuts, blinking, mouth shapes, sharpening and noise can change these values. Select a window inside one shot and inspect adjacent frames before accepting a retake.

## Repair open lips during a long rest

Use this only for single-person synthetic dialogue. First reject takes with obstructed mouths or incompatible poses. If the chosen shot already has a clear closed mouth at a similar angle, pass `--rests "$take/rests.json"` to restore.py after reviewing the sync points. Leave the option out to preserve the existing restoration behavior.

```json
{
  "n04": {
    "video": "<silent MP4 SHA-256>",
    "audio": "<WAV SHA-256>",
    "frame": 42
  }
}
```

The frame is a zero-based index in that same native 16 fps clip. Choose it separately for each take. The tool checks the file hashes, single face, hand proximity, aperture, head angle and scale. It maps each source frame interval back to the voice timeline through the approved sync points. Only complete intervals below −42 dBFS RMS in a run of at least four source frames and 250 ms qualify. The reference lip region follows the measured mouth position, eye angle and scale. The compositor matches color on the surrounding skin and softens the edge and the first and last frames of the rest. The restoration record saves the reference, timing and per-frame amounts.

Check the entry and exit at normal speed and frame by frame. A closed reference can still produce a jump in expression. Reject distracting transitions. Compare voiced aperture and consonant releases as well as both median and peak opening in the pauses. When interpreting detail.py, separate intentional changes to the mouth from the effects of enhancement by comparing against a run without the rest option.

For a shot where the eye detail appears harsh while the lip edges look soft, try `--natural n05` on restore.py. Repeat the flag for other selected lines. This reduces learned detail to 73% of its previous strength on those lines and adds a luminance correction from the original upscaled lip area, bounded to nine levels per channel. Check both teeth and eyelids at full size. The selected setting is recorded in restoration.json.

## Inspect and refine short spoken transitions

Recompile landmarks.swift to get both lip contours. Add `--articulation "$take/speech.json"` to the restore.py invocation. Keep the approved picture timing, rest references and other settings unchanged for comparison. Use this only for reviewed single-actor synthetic shots with one speaker ID per character. Example plan structure:

```json
{
  "n03": { "video": "<n03 MP4 SHA-256>", "audio": "<n03 WAV SHA-256>" },
  "n05": {
    "video": "<n05 MP4 SHA-256>",
    "audio": "<n05 WAV SHA-256>",
    "reference": "n03",
    "frame": 12,
    "coverage": { "28": 0.83, "29": 0.83 }
  }
}
```

A line with just two hashes receives contour-limited edge enhancement. Energy in the corresponding WAV interval controls the gain, with zero gain at or below −42 dBFS. Frames selected for rest cleanup are excluded. This operates at the source frame rate and does not interpolate across phonemes.

The optional reference is a reviewed open-mouth frame from the same character. Verify that teeth are visible and that the head angles match. Both the reference index and the coverage keys are zero-based 16 fps source frames. Coverage sets a maximum blend fraction of 0.9. Use only on frames already showing teeth. The two inner lip contours constrain the transferred area. The tool scales texture by eye spacing, adjusts local color and softens fine seams. It cannot infer true dental anatomy. A matching speaker ID alone cannot establish visual continuity.

Check restoration.json for the plan and per-frame audio gain. Compare both sides of the consonant closure, the release and adjacent frames at full size. Inspect for a sudden change in tooth spacing or color, dark vertical lines and edge halos. Compare the original mix, captions and clip timing, and run stability.py over the same interval in both exports.

## Generate in-between frames on the voice clock

Use the restored, silent 1080p 16 fps clips, restoration.json and the reviewed episode from the previous step. Run this optional stage before rendering captions. Install onnxruntime in the local Python environment. Place the [RIFE 4.25 lite ONNX export](https://huggingface.co/t9749/rife-4.25-lite-onnx/tree/8d1488a82e19fd2f2ca5b3ee1d1bfacd6787b9df) in `~/.cache/video-engine/rife/rife_v425lite.onnx`. The loader verifies its digest and runs inference locally on the CPU.

```sh
python3 -B inbetween.py "$take/restored" --targets "$take/fit.json" --out "$take/motion"
../../out/bin/vengine check "$take/motion/episode.json" --deep
../../out/bin/vengine render "$take/motion/episode.json"
python3 -B "$example/verify.py" "$take/motion/out.mp4" --dialogue
python3 -B cut.py /tmp/pitter-mouth "$take/motion/out.mp4" --targets "$take/fit.json" > "$take/motion/qa.json"
python3 -B stability.py /tmp/pitter-mouth "$take/restored" "$take/motion" --window 6.1 6.5 > "$take/motion/comparison.json"
```

The reviewed sync_points in episode.json set playback timing. The target report supplies the speech events and original media hashes. The converter uses the global 48 kHz sample clock to identify which 30 fps frames fall in each shot. It preserves the visible 16 fps source frame at a lip contact and any vowel target within one output frame. Other timestamps move toward the centers of the original presentation intervals, with a four-frame transition around anchors. The model receives two neighboring frames from the same shot and their fractional time. Interpolation never crosses a cut. The output omits sync_points because the new frames already include the timing correction. Rebuild from the restored edit if any timing changes.

Read interpolation.json for the exact fractional source indices and generated count. A final duplicated frame may cover a fractional clip duration outside the visible timeline. Check for double teeth, premature mouth opening and moving backgrounds. In cut.py, cadence counts adjacent voiced frames with an aperture change of at most 0.0005 and reports the 95th percentile of absolute first and second differences. These values depend on tracking noise and natural articulation. Compare against the same audio and inspect contact frames. A motionless mouth also has low acceleration.

### Recover lip and tooth detail after interpolation

Use the same short, single-speaker shots as above. Install opencv-python-headless==4.11.0.86 in the Python environment with NumPy and SciPy. Keep the original 16 fps edit and the matching 30 fps interpolation.json together. Decoding holds both uncompressed shots in memory.

```sh
python3 -B definition.py /tmp/pitter-mouth "$take/motion" --source "$take/restored" --out "$take/defined"
../../out/bin/vengine check "$take/defined/episode.json" --deep
../../out/bin/vengine render "$take/defined/episode.json"
python3 -B "$example/verify.py" "$take/defined/out.mp4" --dialogue
python3 -B cut.py /tmp/pitter-mouth "$take/defined/out.mp4" --targets "$take/fit.json" > "$take/defined/qa.json"
python3 -B stability.py /tmp/pitter-mouth "$take/motion" "$take/defined" --window 6.1 6.5 > "$take/defined/comparison.json"
```

The pass aligns each neighboring source crop to the interpolated mouth with bidirectional optical flow. It limits luma correction to existing edges and reduces the contribution of misaligned texture. A seven-frame median of edge strength controls gain within a shot. Exact source frames and quiet intervals below −42 dBFS receive zero gain before re-encoding. Inspect definition.json for per-frame gains and media hashes. Lower --strength if tooth gaps darken or lip texture flickers. Compare voiced cadence and check the teeth in motion as well as on stills. Missing tooth shapes cannot be recovered reliably.

### Match visible teeth to a reviewed frame per actor

Run identity.py on the short defined edit. Review each shot at 30 fps. Choose a clear, unoccluded reference showing the same row of teeth and mark only compatible visible ranges. Frame numbers are zero-based within each clip and both endpoints are included. Use the SHA-256 of the exact defined episode.json. The following ranges apply only to the reviewed rain-dialogue take.

```json
{
  "episode": "2754ef8f7425b92127cb67c0563b31863b54d697b65b237c95d979576774dcd9",
  "actors": {
    "sp01": {
      "reference": ["n03", 21],
      "shots": {
        "n03": [[18, 25]],
        "n05": [[0, 7], [35, 43], [51, 56], [64, 73]]
      }
    },
    "sp02": {"reference": ["n04", 38], "shots": {"n04": [[35, 41]]}}
  }
}
```

```sh
python3 -B identity.py "$take/defined" /tmp/pitter-mouth "$take/review.json" "$take/matched"
../../out/bin/vengine check "$take/matched/episode.json" --deep
../../out/bin/vengine render "$take/matched/episode.json"
python3 -B "$example/verify.py" "$take/matched/out.mp4" --dialogue
python3 -B cut.py /tmp/pitter-mouth "$take/matched/out.mp4" --targets "$take/fit.json" > "$take/matched/qa.json"
python3 -B stability.py /tmp/pitter-mouth "$take/defined" "$take/matched" --window 6.1 6.5
```

Speaker IDs must identify the visible actors. The pass aligns tooth spacing by eye distance and mouth angle, then matches brightness inside overlapping inner lip contours. It eases voiced lip motion within each shot, including outside the dental ranges. The limit is 1.6 pixels per lip at 1080p. Compare contact frames, quiet intervals and changes in tooth visibility. Track weights and displacement in identity.json. A different take needs a fresh review.
