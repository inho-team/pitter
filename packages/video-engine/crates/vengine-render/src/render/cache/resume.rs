use super::*;
use std::sync::atomic::AtomicBool;
use vengine_core::{DrawCtx, Error, PrepareCtx, RenderLog, SceneRenderer, Timeline};

struct Solid {
    color: u8,
    interrupt: bool,
    drawn: AtomicBool,
}
impl SceneRenderer for Solid {
    fn prepare(&mut self, _: &PrepareCtx) -> Result<(), Error> {
        Ok(())
    }
    fn draw(&self, pm: &mut tiny_skia::Pixmap, _: &DrawCtx) {
        self.drawn.store(true, Relaxed);
        pm.fill(tiny_skia::Color::from_rgba8(self.color, 40, 60, 255));
    }
    fn failure(&self) -> Option<String> {
        (self.interrupt && self.drawn.load(Relaxed)).then(|| "test interruption".into())
    }
}

fn run(p: &Prepared, stop: Option<usize>) -> Result<RenderLog, Error> {
    let cache = Cache {
        dir: p.base.clone(),
        encoder: Some([1; 32]),
        keys: keys(p, "audio", false, Sha256::new())?,
        pixels: 1920 * 1080,
        hits: 0.into(),
        writes: 0.into(),
        failures: 0.into(),
    };
    let scenes =
        p.ep.scenes
            .iter()
            .enumerate()
            .map(|(i, s)| {
                Box::new(Solid {
                    color: s.body["color"].as_u64().unwrap() as u8,
                    interrupt: stop == Some(i),
                    drawn: false.into(),
                }) as Box<dyn SceneRenderer>
            })
            .collect();
    let audio: Vec<f32> = (0..48000).map(|i| (i as f32 * 0.05).sin() * 0.2).collect();
    let mut log = RenderLog::default();
    vengine_core::render::render_episode_cached(
        &p.ep,
        &p.tl,
        scenes,
        None,
        &[],
        &p.theme,
        &audio,
        &p.base.join("movie.mp4"),
        &mut log,
        Some(&cache),
    )?;
    Ok(log)
}

fn check_pts(path: &Path) {
    let output = std::process::Command::new("ffprobe")
        .args([
            "-v",
            "error",
            "-show_frames",
            "-show_entries",
            "frame=media_type,best_effort_timestamp_time,nb_samples",
            "-of",
            "json",
        ])
        .arg(path)
        .output()
        .unwrap();
    assert!(output.status.success());
    let data: Value = serde_json::from_slice(&output.stdout).unwrap();
    let mut frames = 0;
    let mut samples = 0;
    for frame in data["frames"].as_array().unwrap() {
        let pts: f64 = frame["best_effort_timestamp_time"]
            .as_str()
            .unwrap()
            .parse()
            .unwrap();
        let expected = if frame["media_type"] == "video" {
            frames += 1;
            f64::from(frames - 1) / 24.
        } else {
            let start = samples;
            samples += frame["nb_samples"].as_u64().unwrap();
            start as f64 / 48000.
        };
        assert!(
            (pts - expected).abs() < 0.00001,
            "{frame}, expected {expected}"
        );
    }
    assert_eq!(frames, 24);
    assert!((48000..49024).contains(&samples));
}

#[test]
fn resume_at_cut_then_edit_only_the_middle_scene() {
    round_trip(7, 8);
    round_trip(1, 2);
}

fn round_trip(a: usize, b: usize) {
    let dir = tempfile::tempdir().unwrap();
    let base = dir.path().to_owned();
    for (id, frames) in [("a", a), ("b", b), ("c", 24 - a - b)] {
        super::super::write_wav(&vec![0.; 2000 * frames], &base.join(format!("{id}.wav"))).unwrap();
    }
    let ep=serde_json::from_value(serde_json::json!({
   "channel":"test","format":{"aspect":"16:9","fps":24},
   "timing":{"lead_in":0,"gap":0,"outro":0},
   "lines":[{"id":"a","narration":"a"},{"id":"b","narration":"b"},{"id":"c","narration":"c"}],
   "scenes":[{"kind":"solid","color":20,"lines":["a"]},{"kind":"solid","color":100,"lines":["b"]},{"kind":"solid","color":200,"lines":["c"]}]
 })).unwrap();
    let tl = Timeline::build(&ep, &base).unwrap();
    let mut p = Prepared {
        ep,
        tl,
        theme: Default::default(),
        base: base.clone(),
        audio_dir: base.clone(),
        json_dir: base.clone(),
        credits: vec![],
        episode_sha256: String::new(),
        scenes: vec![],
        top: None,
        overlays: vec![],
    };
    assert!(matches!(run(&p,Some(1)),Err(Error::Scene(s)) if s=="test interruption"));
    assert!(base.join("segment-0.bin").is_file());
    assert!(!base.join(format!("segment-{a}.bin")).exists());
    let resumed = run(&p, None).unwrap();
    check_pts(&base.join("movie.mp4"));
    p.ep.scenes[1].body["color"] = 150.into();
    let edited = run(&p, None).unwrap();
    check_pts(&base.join("movie.mp4"));
    let first = a as u32;
    let second = (a + b) as u32;
    assert_eq!(
        resumed
            .segments
            .iter()
            .map(|s| (s.start, s.end, s.reused))
            .collect::<Vec<_>>(),
        [
            (0, first, true),
            (first, second, false),
            (second, 24, false)
        ]
    );
    assert_eq!(
        edited.segments.iter().map(|s| s.reused).collect::<Vec<_>>(),
        [true, false, true]
    );
}
