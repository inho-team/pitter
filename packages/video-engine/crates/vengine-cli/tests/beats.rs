use serde_json::{Value, json};
use std::path::Path;
use std::process::Command;
use vengine_core::{Episode, TimeRef, Timeline};

fn episode() -> Value {
    json!({"channel":"t","format":{"aspect":"16:9","fps":30},
    "timing":{"lead_in":0,"outro":8},"lines":[],
    "scenes":[{"kind":"title","lines":[],"title":"Test"}]})
}

fn click(path: &Path, on: bool) -> Result<(), hound::Error> {
    let mut wav = hound::WavWriter::create(
        path,
        hound::WavSpec {
            channels: 1,
            sample_rate: 48000,
            bits_per_sample: 16,
            sample_format: hound::SampleFormat::Int,
        },
    )?;
    for i in 0..384000 {
        wav.write_sample(if on && i % 24000 == 4800 { 30000i16 } else { 0 })?;
    }
    wav.finalize()
}

type Test = Result<(), Box<dyn std::error::Error>>;

#[test]
fn analyze_clicks_cache_and_reject_stale_results() -> Test {
    let dir = tempfile::tempdir()?;
    let path = dir.path().join("ep.json");
    let audio = dir.path().join("click.wav");
    let out = dir.path().join("beats.json");
    let mut ep = episode();
    ep["audio"] = json!({"bgm":{"file":"click.wav","from":0,"to":8}});
    std::fs::write(&path, ep.to_string())?;
    click(&audio, true)?;
    let run = || {
        Command::new(env!("CARGO_BIN_EXE_vengine"))
            .args(["audio", "beats"])
            .arg(&path)
            .arg("--out")
            .arg(&out)
            .output()
    };
    let first = run()?;
    assert!(first.status.success(), "{:?}", first.stderr);
    let read = || -> Result<Value, Box<dyn std::error::Error>> {
        Ok(serde_json::from_slice(&std::fs::read(&out)?)?)
    };
    let grid = read()?;
    assert!((grid["bpm"].as_f64().ok_or("missing bpm")? - 120.).abs() < 0.1);
    assert_eq!(grid["offset_ms"], 100);
    assert_eq!(grid["downbeats"].as_array().ok_or("downbeats")?.len(), 4);
    assert_eq!(grid["source_sha256"].as_str().ok_or("hash")?.len(), 64);
    let beats = grid["beats"].as_array().ok_or("missing grid")?;
    assert_eq!(beats.len(), 16);
    for (i, t) in beats.iter().enumerate() {
        assert!((t.as_f64().ok_or("time")? - 0.1 - i as f64 * 0.5).abs() <= 0.01);
    }
    let modified = out.metadata()?.modified()?;
    assert!(run()?.status.success());
    assert_eq!(modified, out.metadata()?.modified()?);
    ep["audio"]["bgm"]["to"] = json!(7);
    std::fs::write(&path, ep.to_string())?;
    assert!(!run()?.stderr.is_empty());
    assert!(read()?.is_null());
    ep["audio"]["bgm"]["to"] = json!(8);
    std::fs::write(&path, ep.to_string())?;
    std::fs::write(&out, grid.to_string())?;
    click(&audio, false)?;
    assert!(!run()?.stderr.is_empty());
    assert!(read()?.is_null());
    Ok(())
}

#[test]
fn timeline_anchors_and_snap_are_opt_in() -> Test {
    let dir = tempfile::tempdir()?;
    let mut value = episode();
    let original: Episode = serde_json::from_value(value.clone())?;
    let no_grid = Timeline::build(&original, dir.path())?;
    value["beat_grid"] = json!({"bpm":120,"offset":0});
    let ep: Episode = serde_json::from_value(value.clone())?;
    let tl = Timeline::build(&ep, dir.path())?;
    assert_eq!(tl.scene_spans(), no_grid.scene_spans());
    assert_eq!(tl.resolve(&"b12".parse()?), 5.5);
    assert_eq!(tl.resolve(&"b12+0.25".parse()?), 5.75);
    assert_eq!(tl.resolve(&"b12-0.25".parse()?), 5.25);
    let raw = TimeRef::abs(0.61);
    assert_eq!(tl.resolve(&raw), no_grid.resolve(&raw));
    let snap: TimeRef = serde_json::from_value(json!({"time":0.61,"snap":"beat"}))?;
    assert_eq!(tl.resolve(&snap), 0.5);
    value["overlays"] = json!([{"at":0.61,"snap":"beat"},{"at":0.61}]);
    let snapped: Episode = serde_json::from_value(value.clone())?;
    let refs = tl.beat_offsets(&snapped);
    assert_eq!(refs[0].ms, 0);
    assert_eq!(refs[1].ms, 110);
    assert_eq!(
        serde_json::from_value::<TimeRef>(serde_json::to_value(&snap)?)?,
        snap
    );
    assert!(
        no_grid
            .resolve_checked(&original, dir.path(), &snap)
            .is_err()
    );
    assert!(
        tl.resolve_checked(&ep, dir.path(), &"b18".parse()?)
            .is_err()
    );
    for bad in ["b0", "b-0.5", "b1+NaN"] {
        assert!(bad.parse::<TimeRef>().is_err());
    }
    value["scenes"][0]["routes"] = json!([{"from":"b1","to":"b18"}]);
    assert!(Timeline::build(&serde_json::from_value(value)?, dir.path()).is_err());
    Ok(())
}

#[test]
fn deep_report_compares_only_timed_items() -> Test {
    let dir = tempfile::tempdir()?;
    let path = dir.path().join("episode.json");
    let mut ep = episode();
    ep["beat_grid"] = json!({"bpm":120});
    ep["channel"] = json!("example");
    ep["lines"] = json!([{"id":"n01","narration":"Synthetic"}]);
    ep["scenes"] = json!([{"kind":"image","file":"sample.png","rights":"synthetic","lines":["n01"],
         "cuts":[{"at":0.61,"image":"sample.png"},{"at":"b4","image":"sample.png"},{"at":"b6","image":"sample.png"}]}]);
    std::fs::create_dir(dir.path().join("audio"))?;
    click(&dir.path().join("audio/n01.wav"), false)?;
    image::RgbImage::new(240, 160).save(dir.path().join("sample.png"))?;
    ep["scenes"][0]["camera"] = json!([{"at":0.61,"snap":"beat"}]);
    ep["overlays"] = json!([{"type":"tag","text":"Example","at":0.95,"until":"b5"}]);
    std::fs::write(&path, ep.to_string())?;
    let result = Command::new(env!("CARGO_BIN_EXE_vengine"))
        .arg("check")
        .arg(path)
        .args(["--deep", "--json"])
        .output()?;
    let report: Value = serde_json::from_slice(&result.stdout)?;
    assert!(result.status.success(), "{report}");
    let offsets = report["beat_offsets"].as_array().ok_or("missing offsets")?;
    for (field, ms, flag) in [
        ("cuts", 110, true),
        ("camera", 0, false),
        ("overlays", -50, true),
    ] {
        assert!(offsets.iter().any(
            |item| item["path"].as_str().is_some_and(|s| s.contains(field))
                && item["ms"] == ms
                && item["off_beat"] == flag
        ));
    }
    Ok(())
}
