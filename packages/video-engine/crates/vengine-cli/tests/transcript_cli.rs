use serde_json::{Value, json};
use std::{fs, process::Command};

#[test]
fn transcript_keeps_audio_and_rejects_a_stale_cut() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    let path = root.join("take.wav");
    let mut out = hound::WavWriter::create(
        &path,
        hound::WavSpec {
            channels: 1,
            sample_rate: 48000,
            bits_per_sample: 16,
            sample_format: hound::SampleFormat::Int,
        },
    )
    .unwrap();
    for _ in 0..48000 {
        out.write_sample(0i16).unwrap()
    }
    out.finalize().unwrap();
    let original = fs::read(&path).unwrap();
    let run = |data: &Value| {
        fs::write(root.join("request.json"), data.to_string()).unwrap();
        Command::new(env!("CARGO_BIN_EXE_vengine"))
            .current_dir(root)
            .args([
                "narration",
                "transcript",
                "take.wav",
                "take",
                "request.json",
            ])
            .output()
            .unwrap()
    };
    let ok = |data: &Value| -> Value {
        let result = run(data);
        assert!(
            result.status.success(),
            "{}",
            String::from_utf8_lossy(&result.stderr)
        );
        serde_json::from_slice(&result.stdout).unwrap()
    };
    let mut index = json!({"action":"index","modelKey":"local","requestedLanguage":"en","words":[{"text":"We","start":0.05,"end":0.2},{"text":"left.","start":0.3,"end":0.7}]});
    let id = ok(&index)["transcriptId"].clone();
    let cut = json!({"action":"cut","expectedId":id,"ranges":[[0,1]]});
    let op = ok(&cut);
    assert_eq!(op["after"][0]["startUs"], 250_000);
    assert_eq!(
        ok(&json!({"action":"undo","expectedId":id,"clips":op["after"],"edit":op}))["clips"],
        op["before"]
    );
    index["words"][0]["text"] = json!("They");
    assert_ne!(ok(&index)["transcriptId"], id);
    assert!(!run(&cut).status.success());
    assert_eq!(fs::read(path).unwrap(), original);
}
