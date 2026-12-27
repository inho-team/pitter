use super::*;
use vengine_render::proof::digest;

fn still(p: &Prepared, out: &Path, name: String, t: f32) -> Result<String> {
    let frame = vengine_render::draw_frame(
        &composer(p),
        &p.overlays,
        p.ep.format.aspect.size(),
        p.ep.format.fps as f32,
        t,
    )?;
    frame.save_png(out.join(&name))?;
    Ok(name)
}

pub(super) fn export(src: &Source, candidate: Option<&Path>, out: &Path) -> Result<Value> {
    let p = src.prepare(&src.episode, src.themes.clone())?;
    let alt = candidate
        .map(|dir| -> Result<Prepared> {
            if !dir.join(format!("{}.toml", p.ep.channel)).is_file() {
                return Err("missing candidate theme for episode channel".into());
            }
            src.prepare(&src.episode, Some(dir.to_owned()))
        })
        .transpose()?;
    let track = mix(&p, &p.ep.paths(&src.episode).base_dir)?;
    let mut cards = vec![];
    fs::create_dir_all(out)?;
    for (i, (start, end)) in p.tl.scene_spans().into_iter().enumerate() {
        let scene = &p.ep.scenes[i];
        let lines: Vec<_> =
            p.ep.lines
                .iter()
                .filter(|l| scene.lines.contains(&l.id))
                .collect();
        let captions: Vec<_> = lines
            .iter()
            .map(|l| {
                if l.caption.is_empty() {
                    l.narration.clone()
                } else {
                    l.caption.iter().map(|c| c.0.as_str()).collect()
                }
            })
            .collect();
        let t =
            p.tl.lines
                .iter()
                .find(|l| scene.lines.contains(&l.id))
                .map_or((start + end) / 2., |l| (l.start + l.end) / 2.);
        let original = still(&p, out, format!("scene-{i}.png"), t)?;
        let alternate = alt
            .as_ref()
            .map(|a| still(a, out, format!("candidate-{i}.png"), t))
            .transpose()?;
        let audio = format!("scene-{i}.wav");
        let sample = |s: f32| ((s * 48000.).round() as usize).min(track.len());
        vengine_render::write_wav(&track[sample(start)..sample(end)], &out.join(&audio))?;
        let hashes = [
            Some(digest(&out.join(&original))?),
            Some(digest(&out.join(&audio))?),
            alternate
                .as_ref()
                .map(|a| digest(&out.join(a)))
                .transpose()?,
        ];
        cards.push(json!({"index":i,"kind":scene.kind,"line_ids":scene.lines,"start":start,"end":end,"duration":end-start,
 "still":original,"still_time":t,"candidate":alternate,"captions":captions,"audio_slice":audio,"hashes":hashes,
 "overlays":scene.body.get("overlays"),"transition":scene.body.get("transition"),"camera":scene.body.get("camera")}));
    }
    save(
        &out.join("storyboard.json"),
        json!({"episode_sha256":digest(&src.episode)?,"candidate_theme":alt.map(|a|a.theme.name),"cards":cards}),
    )
}
