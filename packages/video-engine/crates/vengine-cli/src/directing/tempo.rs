use super::*;
use vengine_core::{Encoder, Timing};
use vengine_narration::rhythm;

fn movie(p: &Prepared, base: &Path, path: &Path, seconds: f32) -> Result<f32> {
    let fps = p.ep.format.fps;
    let size = p.ep.format.aspect.size();
    let frames = (seconds * fps as f32).ceil() as u32;
    let duration = frames as f32 / fps as f32;
    let tmp = tempfile::tempdir()?;
    let wav = tmp.path().join("sample.wav");
    let mut track = mix(p, base)?;
    track.resize((duration * 48000.) as usize, 0.);
    vengine_render::write_wav(&track, &wav)?;
    let mut encoder = Encoder::start(path, size, fps, &wav)?;
    let comp = composer(p);
    for frame in 0..frames {
        let pm = vengine_render::draw_frame(
            &comp,
            &p.overlays,
            size,
            fps as f32,
            frame as f32 / fps as f32,
        )?;
        encoder.push(pm.data())?;
    }
    encoder.finish()?;
    Ok(duration)
}

pub(super) fn compare(src: &Source, out: &Path) -> Result<Value> {
    let mut ep = src.episode()?;
    let paths = ep.paths(&src.episode.canonicalize()?);
    ep.base_dir = Some(paths.base_dir.clone());
    ep.audio_dir = Some(paths.audio_dir.clone());
    let dir = src.audio.as_ref().unwrap_or(&paths.audio_dir);
    let tl = Timeline::build(&ep, dir)?;
    let count = tl
        .lines
        .iter()
        .take_while(|l| l.end <= 12.)
        .count()
        .max(1)
        .min(tl.lines.len());
    if count == 0 {
        return Err("tempo needs narration".into());
    }
    let audit = rhythm::audit(&ep, dir)?;
    let mut hints = audit.warnings;
    let mut seen = std::collections::HashMap::new();
    for line in &ep.lines {
        if let Some(first) = seen.insert(line.narration.trim().to_lowercase(), &line.id) {
            hints.push(format!(
                "{} repeats {first}; listen before editing",
                line.id
            ));
        }
    }
    let pauses: Vec<i64> = serde_json::to_value(audit.boundaries)?
        .as_array()
        .into_iter()
        .flatten()
        .take(count - 1)
        .filter_map(|b| b["recorded_ms"].as_i64())
        .collect();
    let tmp = tempfile::tempdir()?;
    let file = tmp.path().join("episode.json");
    fs::create_dir_all(out)?;
    let mut rows = vec![];
    for (name, lead_in, gap) in [
        ("tight", 0.15, 0.),
        ("default", 0.6, 0.12),
        ("relaxed", 0.9, 0.35),
    ] {
        ep.timing = Timing {
            lead_in,
            gap,
            add_gap: gap > 0.,
            ..Timing::default()
        };
        fs::write(&file, serde_json::to_vec(&ep)?)?;
        let p = src.prepare(&file, src.themes.clone())?;
        let line = &p.tl.lines[count - 1];
        let end = line.end.min(line.start + 12.);
        let clip = format!("{name}.mp4");
        let duration = movie(&p, &paths.base_dir, &out.join(&clip), end)?;
        let mean = (!pauses.is_empty())
            .then(|| pauses.iter().sum::<i64>() as f32 / pauses.len() as f32 + gap * 1000.);
        rows.push(json!({"name":name,"clip":clip,"duration":duration,"mean_pause_ms":mean,"timing":ep.timing}));
    }
    save(
        &out.join("tempo.json"),
        json!({"samples":rows,"line_ids":ep.lines.iter().take(count).map(|l|&l.id).collect::<Vec<_>>(),"retake_candidates":hints}),
    )
}
