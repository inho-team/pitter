use serde_json::{Value, json};
use std::{fs, process::Command};

#[test]
fn local_review_round_trip() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    let run = |args: &[&str]| {
        let output = Command::new(env!("CARGO_BIN_EXE_vengine"))
            .current_dir(root)
            .args(args)
            .output()
            .unwrap();
        assert!(
            output.status.success(),
            "{args:?}: {}",
            String::from_utf8_lossy(&output.stderr)
        );
        serde_json::from_slice::<Value>(&output.stdout).unwrap()
    };
    let ep = json!({"channel":"demo","format":{"aspect":"16:9","fps":24},
 "lines":[{"id":"a","narration":"Try again."},{"id":"b","narration":"Try again."}],
 "scenes":[{"kind":"card","lines":["a"],"heading":"One"},{"kind":"card","lines":["b"],"heading":"Two"}],
 "audio":{"bgm":{"file":"audio/a.wav","rights":"own","from":0,"to":"b.end","duck_db":-8},
 "sfx":[{"file":"audio/a.wav","rights":"own","at":"a.start"}]}});
    fs::write(root.join("episode.json"), ep.to_string()).unwrap();
    fs::create_dir(root.join("audio")).unwrap();
    for id in ["a", "b"] {
        let mut w = hound::WavWriter::create(
            root.join(format!("audio/{id}.wav")),
            hound::WavSpec {
                channels: 1,
                sample_rate: 48000,
                bits_per_sample: 16,
                sample_format: hound::SampleFormat::Int,
            },
        )
        .unwrap();
        for i in 0..24000 {
            w.write_sample(((i as f32 * 0.05).sin() * 4000.) as i16)
                .unwrap();
        }
        w.finalize().unwrap();
    }
    let qa = run(&["audio-qa", "episode.json", "--json"]);
    assert!(qa["loudness"]["integrated_lufs"].is_number());
    assert!(qa["loudness"]["true_peak_dbtp"].is_number());
    assert_eq!(qa["sfx"][0]["masking"], true);
    assert!(qa["bgm"]["ducked_ms"].as_u64().unwrap() > 0);
    assert!(!qa["unchecked"].as_array().unwrap().is_empty());
    let tempo = run(&["tempo", "episode.json", "--json"]);
    let rows = tempo["samples"].as_array().unwrap();
    assert_eq!(rows.len(), 3);
    for pair in rows.windows(2) {
        for field in ["duration", "mean_pause_ms"] {
            assert!(pair[0][field].as_f64() < pair[1][field].as_f64());
        }
    }
    assert!(!tempo["retake_candidates"].as_array().unwrap().is_empty());
    // Reuse the saved preset on another episode without changing its source recordings.
    let mut next = ep.clone();
    next["timing"] = rows[2]["timing"].clone();
    fs::write(root.join("next.json"), next.to_string()).unwrap();
    let later = run(&["storyboard", "next.json", "--out", "later", "--json"]);
    let sheet = run(&[
        "brand-scan",
        "tempo/default.mp4",
        "--channel",
        "demo",
        "--json",
    ]);
    assert!(sheet["colors"]["accent"].as_str().unwrap().starts_with('#'));
    assert!(root.join("brand/preview.png").is_file());
    let board = run(&[
        "storyboard",
        "episode.json",
        "--candidate",
        "brand/themes",
        "--json",
    ]);
    assert_eq!(board["cards"].as_array().unwrap().len(), 2);
    assert!(later["cards"][1]["start"].as_f64() > board["cards"][1]["start"].as_f64());
    for key in ["still", "candidate", "audio_slice"] {
        assert!(
            root.join("review")
                .join(board["cards"][0][key].as_str().unwrap())
                .is_file()
        );
    }
    assert_eq!(board["cards"][0]["captions"][0], "Try again.");
    assert_eq!(
        fs::read_to_string(root.join("episode.json")).unwrap(),
        ep.to_string()
    );
}
