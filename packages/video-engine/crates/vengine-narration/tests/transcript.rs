#![cfg(test)]

use serde_json::{Value, json};
use std::{fs, path::Path};
use vengine_core::words::Word;
use vengine_narration::transcript::{Clip, Edit, OUTLINE_PAGE_BYTES, execute, find_retakes};

fn words(s: &str) -> Vec<Word> {
    s.split_whitespace()
        .enumerate()
        .map(|(i, w)| Word {
            text: w.into(),
            start: i as f32 * 0.25 + 0.05,
            end: i as f32 * 0.25 + 0.2,
        })
        .collect()
}
#[test]
fn longest_normalized_take_excludes_emphasis() {
    assert_eq!(
        find_retakes(&words("I want to show, i WANT to show you")),
        vec![0..4]
    );
    assert_eq!(
        find_retakes(&words("가자 지금! 가자 지금 가자 지금")),
        vec![0..2, 2..4]
    );
    assert!(find_retakes(&words("no no no no no no")).is_empty());
    let s = "a b c d e f g h i j k l";
    assert_eq!(find_retakes(&words(&format!("{s} {s}"))), vec![0..12]);
}

fn fixture() -> (tempfile::TempDir, std::path::PathBuf) {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("sample.wav");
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
    for i in 0..48000 {
        let ms = i / 48;
        out.write_sample(if (220..240).contains(&ms) || (770..790).contains(&ms) {
            0i16
        } else {
            12000i16
        })
        .unwrap();
    }
    out.finalize().unwrap();
    (dir, path)
}
fn run(path: &Path, request: Value) -> Value {
    execute(path, "fixture", request).unwrap()
}
fn index(path: &Path, model: &str) -> Value {
    run(
        path,
        json!({"action":"index","modelKey":model,"requestedLanguage":"en","words":words("a b a b")}),
    )
}

#[test]
fn checks_expected_id_and_media_before_cutting() {
    let (dir, path) = fixture();
    let id = index(&path, "first")["transcriptId"].clone();
    assert_eq!(id.as_str().unwrap().len(), 12);
    let cut = json!({"action":"cut","expectedId":id,"ranges":[[0,2]]});
    assert!(execute(&path, "../outside", cut.clone()).is_err());
    let new = index(&path, "second")["transcriptId"].clone();
    assert_ne!(id, new);
    assert!(execute(&path, "fixture", cut.clone()).is_err());
    let file = dir.path().join("transcripts/fixture.json");
    let mut record: Value = serde_json::from_slice(&fs::read(&file).unwrap()).unwrap();
    let current = json!({"action":"cut","expectedId":new,"ranges":[[0,2]]});
    record["words"][0]["text"] = json!("different");
    fs::write(&file, record.to_string()).unwrap();
    assert!(execute(&path, "fixture", current.clone()).is_err());
    index(&path, "second");
    let stamp = fs::metadata(&path).unwrap().modified().unwrap();
    fs::File::options()
        .write(true)
        .open(&path)
        .unwrap()
        .set_modified(stamp + std::time::Duration::from_secs(1))
        .unwrap();
    assert!(execute(&path, "fixture", current.clone()).is_err());
    index(&path, "second");
    fs::write(&path, b"short").unwrap();
    assert!(execute(&path, "fixture", current).is_err());
}

#[test]
fn snaps_to_actual_pauses_merges_ranges_and_undoes_once() {
    let (_dir, path) = fixture();
    let id = index(&path, "a")["transcriptId"].clone();
    let op = run(
        &path,
        json!({"action":"cut","expectedId":id,"ranges":[[2,3],[1,2],[1,2]]}),
    );
    let edit: Edit = serde_json::from_value(op).unwrap();
    assert_eq!(edit.after.len(), 2);
    assert!((220000..=240000).contains(&edit.after[0].end_us));
    assert!((770000..=790000).contains(&edit.after[1].start_us));
    assert!(edit.undo(&[]).is_err());
    assert_eq!(
        edit.undo(&edit.after).unwrap(),
        vec![Clip {
            start_us: 0,
            end_us: 1_000_000
        }]
    );
    let outline = run(
        &path,
        json!({"action":"outline","expectedId":id,"clips":edit.after}),
    );
    assert_eq!(outline["sentences"][0]["text"], "a");
    assert_eq!(outline["sentences"][1]["firstWord"], 3);
    assert!(
        execute(
            &path,
            "fixture",
            json!({"action":"cut","expectedId":id,"ranges":[[0,5]]})
        )
        .is_err()
    );
}

#[test]
fn page_cursor_counts_escaped_utf8_and_preserves_reordered_clips() {
    let (_dir, path) = fixture();
    let id=run(&path,json!({"action":"index","modelKey":"a","requestedLanguage":"ko","words":words("하나 둘 셋 넷")}))["transcriptId"].clone();
    let clips: Vec<_> = (0..900)
        .map(|_| json!({"startUs":500000,"endUs":1000000}))
        .collect();
    let mut from = 0.;
    let mut total = 0;
    loop {
        let page = run(
            &path,
            json!({"action":"outline","expectedId":id,"clips":clips,"fromSec":from}),
        );
        assert!(serde_json::to_vec(&page).unwrap().len() <= OUTLINE_PAGE_BYTES);
        let rows = page["sentences"].as_array().unwrap();
        assert_eq!(rows[0]["clip"], total);
        total += rows.len();
        let Some(next) = page["nextFromSec"].as_f64() else {
            break;
        };
        assert!(next > from);
        from = next;
    }
    assert_eq!(total, 900);
}

#[test]
fn trims_short_handles_and_preserves_other_instances_of_a_clip() {
    let (_dir, path) = fixture();
    let id = index(&path, "a")["transcriptId"].clone();
    let clip = json!({"startUs":30_000,"endUs":980_000});
    let op = run(
        &path,
        json!({"action":"cut","expectedId":id,"clips":[clip,clip],"clip":1,"ranges":[[0,1],[3,4]]}),
    );
    assert_eq!(op["after"].as_array().unwrap().len(), 2);
    assert_eq!(op["after"][0], clip);
    let undo = run(
        &path,
        json!({"action":"undo","expectedId":id,"clips":op["after"],"edit":op}),
    );
    assert_eq!(undo["clips"], json!([clip, clip]));
    assert_eq!(
        run(&path, json!({"action":"retakes","expectedId":id}))["ranges"],
        json!([[0, 2]])
    );
}

#[test]
fn punctuation_pauses_and_word_limit_split_sentences() {
    let (_dir, path) = fixture();
    let mut tokens: Vec<_> = (0..42)
        .map(|i| json!({"text":"yes","start":i as f64/200.,"end":i as f64/200.+0.003}))
        .collect();
    tokens[0]["text"] = json!("Hello!");
    tokens.push(json!({"text":"again","start":0.9,"end":0.95}));
    let id = run(
        &path,
        json!({"action":"index","modelKey":"a","requestedLanguage":"en","words":tokens}),
    )["transcriptId"]
        .clone();
    let page = run(&path, json!({"action":"outline","expectedId":id}));
    let starts: Vec<_> = page["sentences"]
        .as_array()
        .unwrap()
        .iter()
        .map(|s| s["firstWord"].as_u64().unwrap())
        .collect();
    assert_eq!(starts, [0, 1, 41, 42]);
}
