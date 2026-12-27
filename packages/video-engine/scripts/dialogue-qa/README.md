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
