# Review a dialogue take locally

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
