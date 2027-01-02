use serde_json::{Value, json};
use std::{fs, path::Path, process::Command};

fn export(dir: &Path, format: &str, data: &Value) -> std::io::Result<std::process::Output> {
    fs::write(dir.join("edit.json"), data.to_string())?;
    Command::new(env!("CARGO_BIN_EXE_vengine"))
        .current_dir(dir)
        .args(["interchange", "edit.json", "--format", format])
        .output()
}

#[test]
fn ntsc_media_timecode_centered_edits_and_distinct_subtitles() {
    let temp = tempfile::tempdir().unwrap();
    let dir = temp.path();
    let source = "A & B.mov";
    let output = Command::new("ffmpeg")
        .current_dir(dir)
        .args([
            "-loglevel",
            "error",
            "-f",
            "lavfi",
            "-i",
            "color=s=64x32:r=30000/1001:d=3",
            "-f",
            "lavfi",
            "-i",
            "anullsrc=d=3",
            "-c:v",
            "mpeg4",
            "-timecode",
            "01:00:00;00",
            source,
        ])
        .output()
        .unwrap();
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    let cue = json!({"startUs":0,"endUs":1001000,"text":"Hello"});
    let data = json!({"fps":{"num":30000,"den":1001},"clips":[{"file":source,"durationUs":1001000},{"file":source,"durationUs":1001000,"overlapUs":166833}],"subtitles":[[cue],[cue]],"effects":["normalize","mute","letterbox"]});
    fs::write(dir.join("edit-1.srt"), "keep").unwrap();
    #[cfg(unix)]
    std::os::unix::fs::symlink("edit-1.srt", dir.join("edit.xml")).unwrap();
    for format in ["xmeml", "fcpxml"] {
        let out = export(dir, format, &data).unwrap();
        assert!(
            out.status.success(),
            "{}",
            String::from_utf8_lossy(&out.stderr)
        );
        let result: Value = serde_json::from_slice(&out.stdout).unwrap();
        assert!(result["notes"].as_array().unwrap().len() >= 3);
        let paths = result["subtitles"].as_array().unwrap();
        assert_eq!(paths.len(), 2);
        assert_ne!(paths[0], paths[1]);
        for file in paths {
            assert!(
                fs::read_to_string(dir.join(file.as_str().unwrap()))
                    .unwrap()
                    .contains("00:00:00,000 --> 00:00:01,001")
            );
        }
        let xml = fs::read_to_string(dir.join(result["project"].as_str().unwrap())).unwrap();
        assert!(xml.contains("A%20%26%20B.mov"));
        let doc = roxmltree::Document::parse_with_options(
            &xml,
            roxmltree::ParsingOptions {
                allow_dtd: true,
                ..Default::default()
            },
        )
        .unwrap();
        let root = doc.root_element();
        assert_eq!(root.tag_name().name(), format);
        if format == "xmeml" {
            assert_eq!(root.attribute("version"), Some("4"));
            let values = |tag: &str| {
                root.descendants()
                    .filter(|n| n.has_tag_name(tag))
                    .filter_map(|n| n.text())
                    .collect::<Vec<_>>()
            };
            assert_eq!(&values("start")[..2], ["0", "28"]);
            assert_eq!(&values("end")[..2], ["28", "55"]);
            assert_eq!(&values("in")[..2], ["0", "3"]);
            assert!(values("frame").contains(&"107892"));
            assert!(
                root.descendants().any(|n| n.has_tag_name("audio")
                    && n.descendants().any(|x| x.has_tag_name("clipitem")))
            );
        } else {
            assert_eq!(root.attribute("version"), Some("1.10"));
            let clips: Vec<_> = root
                .descendants()
                .filter(|n| n.has_tag_name("asset-clip"))
                .collect();
            assert_eq!(clips.len(), 2);
            assert_eq!(clips[1].attribute("offset"), Some("28028/30000s"));
            assert_eq!(clips[1].attribute("start"), Some("108002895/30000s"));
        }
    }
    assert_eq!(fs::read_to_string(dir.join("edit-1.srt")).unwrap(), "keep");
}

#[test]
fn refuse_effects_and_escaping_inputs_before_output() {
    let temp = tempfile::tempdir().unwrap();
    let dir = temp.path();
    let dir = &dir.join("project");
    fs::create_dir(dir).unwrap();
    fs::write(temp.path().join("outside.mov"), "outside").unwrap();
    for effect in [
        "zoom", "reframe", "J-cut", "L-cut", "wipe", "speed", "color", "chroma", "unknown",
    ] {
        let data = json!({"fps":{"num":24,"den":1},"clips":[{"file":"clip.mov","durationUs":1000000,"effects":[effect]}]});
        let out = export(dir, "xmeml", &data).unwrap();
        assert!(!out.status.success());
        assert!(String::from_utf8_lossy(&out.stderr).contains("MP4"));
    }
    let out = export(
        dir,
        "fcpxml",
        &json!({"fps":{"num":24,"den":1},"clips":[{"file":"../outside.mov","durationUs":1000000}]}),
    )
    .unwrap();
    assert!(!out.status.success());
    assert!(String::from_utf8_lossy(&out.stderr).contains("workspace"));
    assert_eq!(fs::read_dir(dir).unwrap().count(), 1);
}
