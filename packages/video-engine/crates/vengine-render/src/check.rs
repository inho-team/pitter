use std::path::{Path, PathBuf};

use serde::Serialize;
use vengine_core::{Episode, Error, Timeline};

use crate::render::{RenderScope, prepare_render};
use crate::{Failure, registry};

#[derive(Debug, Serialize)]
struct Issue {
    code: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    scene: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    line: Option<String>,
    message: String,
}

impl Issue {
    fn new(code: &str, message: impl Into<String>) -> Issue {
        Issue {
            code: code.into(),
            scene: None,
            line: None,
            message: message.into(),
        }
    }
    fn scene(mut self, s: usize) -> Issue {
        self.scene = Some(s);
        self
    }
}

#[derive(Debug, Serialize)]
struct Report {
    ok: bool,
    verdict: &'static str,
    episode: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    lines: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    scenes: Option<usize>,
    /// State of the sentence WAVs: "ok" (all present), "none" (none present, time checks skipped), "partial" (some missing, an error)
    #[serde(skip_serializing_if = "Option::is_none")]
    audio: Option<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    audio_dir: Option<String>,
    /// Video length when the timeline was built (seconds)
    #[serde(skip_serializing_if = "Option::is_none")]
    total_secs: Option<f32>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    beat_offsets: Vec<vengine_core::beats::Offset>,
    #[serde(skip_serializing_if = "Option::is_none")]
    scene_spans: Option<Vec<(f32, f32)>>,
    /// Check stages actually run
    checked: Vec<&'static str>,
    errors: Vec<Issue>,
    warnings: Vec<Issue>,
}

/// Returns whether episode ep is a full-length landscape video with narration but no background music.
fn lacks_music(ep: &Episode) -> bool {
    ep.format.aspect == vengine_core::Aspect::Wide && !ep.lines.is_empty() && ep.audio.bgm.is_none()
}

fn strings(code: &str, msgs: Vec<String>) -> Vec<Issue> {
    msgs.into_iter().map(|m| Issue::new(code, m)).collect()
}

/// Checks episode with audio and themes applied. deep selects the thorough check and json the output format.
pub fn run(
    episode: &Path,
    audio: Option<PathBuf>,
    deep: bool,
    themes: Option<PathBuf>,
    json: bool,
) -> Result<(), Failure> {
    let episode_bytes = vengine_core::read_episode_bytes(episode)
        .map_err(|e| Failure::Other(format!("{}: {e}", episode.display())))?;
    let mut r = Report {
        ok: false,
        verdict: "invalid",
        episode: episode.display().to_string(),
        lines: None,
        scenes: None,
        audio: None,
        audio_dir: None,
        total_secs: None,
        beat_offsets: Vec::new(),
        scene_spans: None,
        checked: vec!["schema"],
        errors: Vec::new(),
        warnings: Vec::new(),
    };
    match serde_json::from_slice::<Episode>(&episode_bytes) {
        Err(e) => r
            .errors
            .push(Issue::new("schema", format!("JSON error: {e}"))),
        Ok(ep) => check_episode(&ep, episode, audio, deep, themes, &mut r),
    }
    r.ok = r.errors.is_empty();
    r.verdict = if r.ok {
        if r.warnings.is_empty() {
            "ok"
        } else {
            "ok_with_warnings"
        }
    } else {
        "invalid"
    };

    if json {
        println!("{}", serde_json::to_string(&r).map_err(Error::from)?);
        return if r.ok {
            Ok(())
        } else {
            Err(Failure::Reported(2))
        };
    }
    for offset in &r.beat_offsets {
        eprintln!(
            "{}: {:+} ms{}",
            offset.path,
            offset.ms,
            if offset.off_beat { " (off beat)" } else { "" }
        );
    }
    for w in &r.warnings {
        eprintln!("note: {}", w.message);
    }
    if !r.ok {
        return Err(Failure::Validation(
            r.errors.into_iter().map(|i| i.message).collect(),
        ));
    }
    let len = r
        .total_secs
        .map(|t| format!(", length {t:.1}s"))
        .unwrap_or_default();
    println!(
        "check passed: {} sentences, {} scenes{len} (checked: {})",
        r.lines.unwrap_or(0),
        r.scenes.unwrap_or(0),
        r.checked.join(", ")
    );
    Ok(())
}

fn check_episode(
    ep: &Episode,
    episode: &Path,
    audio: Option<PathBuf>,
    deep: bool,
    themes: Option<PathBuf>,
    r: &mut Report,
) {
    r.lines = Some(ep.lines.len());
    r.checked.push("currency");
    for (id, message) in vengine_narration::currency::warnings(&ep.lines) {
        let mut issue = Issue::new("currency_krw", message);
        issue.line = Some(id);
        r.warnings.push(issue);
    }
    r.scenes = Some(ep.scenes.len());
    let tall = ep.format.aspect == vengine_core::Aspect::Tall;
    let overlays = || {
        std::iter::once((None, ep.overlays.as_slice())).chain(
            ep.scenes.iter().enumerate().filter_map(|(index, s)| {
                Some((Some(index), s.body.get("overlays")?.as_array()?.as_slice()))
            }),
        )
    };
    for (scene, items) in overlays() {
        for msg in vengine_overlay::chronology_diagnostics(items, None, tall) {
            let mut warning = Issue::new("chronology_width", msg);
            warning.scene = scene;
            r.warnings.push(warning);
        }
    }

    r.checked.push("validate");
    let mut bad_scenes = Vec::new();
    if let Err(errs) = registry::validate(ep) {
        for e in errs {
            bad_scenes.extend(e.scene());
            r.errors.push(Issue {
                code: e.code().into(),
                scene: e.scene(),
                line: e.line().map(str::to_string),
                message: e.to_string(),
            });
        }
    }

    if deep && lacks_music(ep) {
        r.warnings.push(Issue::new(
            "no_bgm",
            "there is no background music (audio.bgm). Add it unless this is intended",
        ));
    }

    r.checked.push("build");
    for (i, s) in ep.scenes.iter().enumerate() {
        if s.kind == "map"
            && s.body["fronts"].as_array().is_some_and(|a| !a.is_empty())
            && s.body["credit"]
                .as_str()
                .is_none_or(|v| v.trim().is_empty())
        {
            r.warnings.push(
                Issue::new(
                    "front_credit",
                    "Add a source credit for the map boundaries.",
                )
                .scene(i),
            );
        }
        if bad_scenes.contains(&i) {
            continue;
        }
        if let Err(e) = registry::build(s, i) {
            r.errors
                .push(Issue::new("scene", format!("scene {}({}): {e}", i + 1, s.kind)).scene(i));
        }
    }

    let audio_dir = audio.unwrap_or_else(|| ep.paths(episode).audio_dir);
    r.audio_dir = Some(audio_dir.display().to_string());
    let missing: Vec<&str> = ep
        .lines
        .iter()
        .filter(|l| !audio_dir.join(format!("{}.wav", l.id)).exists())
        .map(|l| l.id.as_str())
        .collect();
    if !ep.lines.is_empty() && missing.len() == ep.lines.len() {
        r.audio = Some("none");
        r.warnings.push(Issue::new(
            "no_audio",
            format!(
                "no sentence WAVs in {}, so the time and word reference checks were skipped. Before the narration exists, make placeholder WAVs with `vengine narration draft` and pass them with --audio",
                audio_dir.display()
            ),
        ));
        return;
    }
    if !missing.is_empty() {
        r.audio = Some("partial");
        r.errors.push(Issue::new(
            "missing_audio",
            format!(
                "{} is missing sentence WAVs: {}",
                audio_dir.display(),
                missing.join(", ")
            ),
        ));
        return;
    }
    r.audio = Some("ok");
    r.checked.push("timeline");
    match Timeline::build(ep, &audio_dir) {
        Ok(tl) => {
            if deep {
                r.beat_offsets = tl.beat_offsets(ep);
            }
            r.total_secs = Some(tl.total);
            for (scene, items) in overlays() {
                for msg in vengine_overlay::chronology_diagnostics(items, Some(&tl), tall) {
                    let mut issue = Issue::new("chronology_time", msg);
                    issue.scene = scene;
                    r.errors.push(issue);
                }
            }
            r.scene_spans = Some(tl.scene_spans());
            for (index, scene) in ep.scenes.iter().enumerate() {
                if scene.kind == "map" && !bad_scenes.contains(&index) {
                    for msg in vengine_map::front_timing_errors(&scene.body, &tl) {
                        r.errors.push(Issue::new("front_time", msg).scene(index));
                    }
                }
                if scene.kind != "footage" || scene.body.get("cuts").is_some() {
                    continue;
                }
                let (start, end) = tl.scene_span(scene);
                if let Some(issue) = held_frame(&scene.body, end - start, ep.format.fps as f64) {
                    r.warnings.push(issue.scene(index));
                }
            }
        }
        Err(Error::Validation(v)) => {
            r.errors.extend(strings("word_ref", v));
            return;
        }
        Err(e) => {
            r.errors.push(Issue::new("timeline", e.to_string()));
            return;
        }
    }

    if deep {
        if !r.errors.is_empty() {
            r.warnings.push(Issue::new(
                "deep_skipped",
                "skipped the --deep scene preparation because of errors in earlier stages",
            ));
            return;
        }
        r.checked.push("prepare");
        if let Err(f) = prepare_render(RenderScope::Check, episode, Some(audio_dir), themes, false)
        {
            match f {
                Failure::Validation(v) => r.errors.extend(strings("prepare", v)),
                f => r.errors.push(Issue::new("prepare", failure_text(f))),
            }
        }
    }
}

fn failure_text(f: Failure) -> String {
    match f {
        Failure::Validation(v) | Failure::LowConfidence(v) => v.join("; "),
        Failure::Other(m) => m,
        Failure::Reported(c) => format!("exit code {c}"),
    }
}

/// The decoder holds the final frame after the selected out point. One frame of rounding is harmless.
fn held_frame(body: &serde_json::Value, span: f32, fps: f64) -> Option<Issue> {
    let duration = body["out"].as_f64()? - body["in"].as_f64().unwrap_or(0.);
    let held = span as f64 - duration;
    if duration <= 0. || held <= fps.recip() + 1e-5 {
        return None;
    }
    Some(Issue::new(
        "footage_hold",
        format!(
            "The last frame will hold for {held:.2}s. The scene lasts {span:.2}s and the clip covers {duration:.2}s."
        ),
    ))
}

#[test]
fn warns_about_a_short_trim_after_retiming() {
    let trim = serde_json::json!({"in":1.5,"out":4.5});
    assert!(held_frame(&trim, 3.0 + 1.0 / 30.0, 30.).is_none());
    assert!(held_frame(&trim, 2.9, 30.).is_none());
    let issue = held_frame(&trim, 3.42, 30.).unwrap();
    assert_eq!(issue.code, "footage_hold");
    assert!(issue.message.contains("0.42s"));
}
