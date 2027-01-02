use std::path::{Path, PathBuf};

use serde_json::json;
use vengine_cli::narration;
use vengine_core::{Episode, Error, Timeline};
use vengine_render::{Failure, validate::validate_episode};

fn load(episode: &Path) -> Result<Episode, Failure> {
    let episode_bytes = vengine_core::read_episode_bytes(episode).map_err(Error::from)?;
    let ep: Episode = serde_json::from_slice(&episode_bytes).map_err(Error::from)?;
    validate_episode(&ep)?;
    Ok(ep)
}

/// Keep original recordings and word timestamps intact. The temporary folder lives
/// through the entire command and is removed even if rendering fails.
fn draft_audio(ep: &Episode, dir: &Path) -> Result<Option<tempfile::TempDir>, Error> {
    let mut files = Vec::new();
    let mut missing = Vec::new();
    for line in &ep.lines {
        if !vengine_core::valid_sentence_id(&line.id) {
            return Err(Error::Audio(format!("invalid sentence id: {}", line.id)));
        }
        let wav = format!("{}.wav", line.id);
        if dir.join(&wav).try_exists()? {
            files.push(wav);
            let words = format!("{}.words.json", line.id);
            if dir.join(&words).try_exists()? {
                files.push(words);
            }
        } else {
            missing.push(line);
        }
    }
    if missing.is_empty() {
        return Ok(None);
    }
    let tmp = tempfile::tempdir()?;
    for line in missing {
        narration::write_draft_line(line, tmp.path(), narration::DRAFT_CPS)?;
    }
    for file in files {
        let src = dir.join(&file);
        let dst = tmp.path().join(file);
        if std::fs::hard_link(&src, &dst).is_err() {
            let mut out = std::fs::File::create_new(dst)?;
            let mut input = std::fs::File::open(src)?;
            std::io::copy(&mut input, &mut out)?;
            out.set_modified(input.metadata()?.modified()?)?;
        }
    }
    Ok(Some(tmp))
}

pub(crate) fn with_audio(
    episode: &Path,
    audio: Option<PathBuf>,
    draft: bool,
    run: impl FnOnce(Option<PathBuf>) -> Result<(), Failure>,
) -> Result<(), Failure> {
    if !draft {
        return run(audio);
    }
    let ep = load(episode)?;
    let tmp = draft_audio(&ep, &ep.paths(episode).audio_dir)?;
    run(tmp.as_ref().map(|d| d.path().to_owned()))
}

// A bounded envelope keeps long recordings out of the Studio protocol.
fn envelope(path: &Path) -> Result<Vec<u8>, Error> {
    let mut reader = hound::WavReader::open(path)?;
    let spec = reader.spec();
    let width = (reader.len() as usize).div_ceil(128).max(1);
    let mut peaks = vec![0u8; 128];
    let mut record = |i: usize, sample: f32| {
        let bin = &mut peaks[i / width];
        *bin = (*bin).max((sample.abs() * 255.0).round() as u8);
    };
    match spec.sample_format {
        hound::SampleFormat::Float => {
            for (i, s) in reader.samples::<f32>().enumerate() {
                record(i, s?);
            }
        }
        hound::SampleFormat::Int => {
            let scale = 2.0_f32.powi(i32::from(spec.bits_per_sample) - 1);
            for (i, s) in reader.samples::<i32>().enumerate() {
                record(i, s? as f32 / scale);
            }
        }
    }
    Ok(peaks)
}

pub(crate) fn subtitles(
    episode: &Path,
    audio: Option<PathBuf>,
    language: &str,
    out: &Path,
) -> Result<(), Failure> {
    use std::io::Write;
    use vengine_core::srt::{Format, cues, encode};
    let format = match out.extension().and_then(|s| s.to_str()) {
        Some("srt") => Format::Srt,
        Some("vtt") => Format::Vtt,
        _ => {
            return Err(Failure::Validation(vec![
                "Choose a .srt or .vtt file.".into(),
            ]));
        }
    };
    let ep = load(episode)?;
    let dir = audio.unwrap_or_else(|| ep.paths(episode).audio_dir);
    let tl = Timeline::build(&ep, &dir)?;
    let subtitles = cues(&ep, &tl, &dir, language)?;
    let text = encode(&subtitles, format)?;
    let report = serde_json::to_string(&subtitles).map_err(Error::from)?;
    std::fs::File::create_new(out)
        .and_then(|mut f| f.write_all(text.as_bytes()))
        .map_err(Error::from)?;
    println!("{report}");
    Ok(())
}

pub(crate) fn run(episode: &Path, audio: Option<PathBuf>, json: bool) -> Result<(), Failure> {
    let ep = load(episode)?;
    let estimate = audio.is_none();
    let dir = audio.unwrap_or_else(|| ep.paths(episode).audio_dir);
    let tmp = if estimate {
        draft_audio(&ep, &dir)?
    } else {
        None
    };
    let recordings = tmp.as_ref().map_or(dir.as_path(), |d| d.path());
    let tl = Timeline::build(&ep, recordings)?;
    let scenes = ep.scenes.iter().zip(tl.scene_spans());
    if json {
        let lines: Vec<_> = tl
            .lines
            .iter()
            .map(|l| {
                let peaks = envelope(&recordings.join(format!("{}.wav", l.id)))?;
                Ok(json!({"id": l.id, "start": l.start, "end": l.end, "peaks":peaks,"gainDb":ep.audio.narration_gain_db.get(&l.id).copied().unwrap_or_default()}))
            })
            .collect::<Result<_, Error>>()?;
        let scenes: Vec<_> = scenes
            .map(|(s, (start, end))| json!({"kind": s.kind, "start": start, "end": end}))
            .collect();
        let result = json!({"ok": true, "draft": tmp.is_some(), "fps": ep.format.fps, "totalSecs": tl.total, "lines": lines, "scenes": scenes});
        println!("{result}");
    } else {
        println!(
            "{:.3}s at {} fps (draft: {})",
            tl.total,
            ep.format.fps,
            tmp.is_some()
        );
        for (scene, (start, end)) in scenes {
            println!("{start:.3}–{end:.3} {}", scene.kind);
        }
        for line in tl.lines {
            println!("{:.3}–{:.3} {}", line.start, line.end, line.id);
        }
    }
    Ok(())
}
