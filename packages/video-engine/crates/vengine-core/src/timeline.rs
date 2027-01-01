use std::collections::HashMap;
use std::path::Path;

use crate::words::{self, LineWords};
use crate::{Anchor, Episode, Error, Result, Scene, TimeRef, wav};

/// Length of the opening signature for a first scene with `signature: true` (seconds). The timeline leaves this much at the front before the sentences start.
pub const SIGNATURE_SECS: f32 = 1.6;
/// Minimum length of the last title scene (seconds): 0.5-second fade + hold
pub const TITLE_MIN_SECS: f32 = 1.0;

#[derive(Debug, Clone)]
pub struct LineSpan {
    pub id: String,
    pub start: f32,
    pub end: f32,
}

#[derive(Debug, Clone)]
pub struct Timeline {
    pub lines: Vec<LineSpan>,
    pub total: f32,
    grid: Option<crate::beats::Grid>,
    /// (id of the scene's first sentence, or None for title, start, end) in scene order. Starts are always ascending.
    scenes: Vec<(Option<String>, f32, f32)>,
    /// Signature section before the first scene
    signature: Option<(f32, f32)>,
    /// (script narration, word times) of sentences that have word references (`n19@여든일곱`)
    words: HashMap<String, (String, LineWords)>,
    /// The episode's default board (`Episode::board_style`). Used when a board scene has no `style`.
    pub board_style: Option<String>,
}

// A speech-driven shot is valid only for the recording that drove the performance.
fn check_dialogue_audio(ep: &Episode, dir: &Path) -> Result<()> {
    use sha2::{Digest, Sha256};
    for sc in &ep.scenes {
        let Some(expected) = sc.body.get("dialogue_audio_sha256") else {
            continue;
        };
        let [id] = sc.lines.as_slice() else {
            return Err(Error::Timeline(
                "dialogue_audio_sha256 requires a single sentence".into(),
            ));
        };
        if sc.kind != "footage" || !ep.lines.iter().any(|l| l.id == *id) {
            return Err(Error::Timeline(format!("invalid dialogue shot for {id}")));
        }
        let mut hash = Sha256::new();
        let mut file = std::fs::File::open(dir.join(format!("{id}.wav")))
            .map_err(|e| Error::Timeline(format!("{id}: {e}")))?;
        std::io::copy(&mut file, &mut hash).map_err(|e| Error::Timeline(format!("{id}: {e}")))?;
        if *expected != format!("{:x}", hash.finalize()) {
            return Err(Error::Timeline(format!(
                "{id}: dialogue audio changed; regenerate the shot and check lip sync"
            )));
        }
    }
    Ok(())
}

impl Timeline {
    /// Builds the timeline from the sentence order of episode ep and the recording lengths in the folder audio_dir.
    pub fn build(ep: &Episode, audio_dir: &Path) -> Result<Timeline> {
        for (id, gain) in &ep.audio.narration_gain_db {
            if !(-60.0..=12.0).contains(gain) {
                return Err(Error::Audio(format!("Invalid narration gain for {id}")));
            }
        }
        check_dialogue_audio(ep, audio_dir)?;
        let t = ep.timing;
        let signature = ep
            .scenes
            .first()
            .filter(|s| s.signature)
            .map(|_| (0.0, SIGNATURE_SECS));
        let origin = signature.map_or(0.0, |s| s.1);
        let mut lines = Vec::new();
        let mut cursor = origin + t.lead_in;
        for l in &ep.lines {
            let path = audio_dir.join(format!("{}.wav", l.id));
            let r = hound::WavReader::open(&path)
                .map_err(|e| Error::Timeline(format!("{}: {e}", path.display())))?;
            let dur = r.duration() as f32 / r.spec().sample_rate as f32;
            lines.push(LineSpan {
                id: l.id.clone(),
                start: cursor,
                end: cursor + dur,
            });
            cursor += dur + t.added_gap();
        }
        let last_end = lines.last().map_or(origin + t.lead_in, |l| l.end);
        let mut total = last_end + t.outro;

        let n = ep.scenes.len();
        let mut starts: Vec<(Option<String>, f32)> = Vec::new();
        for (i, sc) in ep.scenes.iter().enumerate() {
            if sc.kind == "title" && sc.lines.is_empty() {
                if i + 1 != n {
                    return Err(Error::Timeline(format!(
                        "scene {}(title): a title without sentences must be the last scene",
                        i + 1
                    )));
                }
                let start = if i == 0 {
                    origin
                } else {
                    last_end + t.added_gap()
                };
                total = total.max(start + TITLE_MIN_SECS);
                starts.push((None, start));
                continue;
            }
            let first = sc.lines.first().ok_or_else(|| {
                Error::Timeline(format!("scene {}({}) has no sentences", i + 1, sc.kind))
            })?;
            let span = lines.iter().find(|l| &l.id == first).ok_or_else(|| {
                Error::Timeline(format!("scene {}: sentence {first} not found", i + 1))
            })?;
            starts.push((
                Some(first.clone()),
                if i == 0 { origin } else { span.start },
            ));
        }
        if starts.windows(2).any(|w| w[1].1 < w[0].1) {
            return Err(Error::Timeline(
                "scene start times do not match the script order".into(),
            ));
        }
        let scenes = starts
            .iter()
            .enumerate()
            .map(|(i, (key, start))| {
                let end = starts.get(i + 1).map_or(total, |n| n.1);
                (key.clone(), *start, end)
            })
            .collect();
        let words = load_word_refs(ep, audio_dir)?;
        let timeline = Timeline {
            grid: ep.beat_grid,
            lines,
            total,
            scenes,
            signature,
            words,
            board_style: ep.board_style.clone(),
        };
        if let Some(grid) = timeline.grid {
            grid.validate(total)?;
        }
        for (path, r) in crate::validate::all_refs(ep) {
            if r.snap || matches!(r.anchor, Anchor::Beat(_)) {
                timeline
                    .check_beat(&r)
                    .map_err(|e| Error::Timeline(format!("{path}: {e}")))?;
            }
        }
        Ok(timeline)
    }

    /// (start, end) in scene order
    pub fn scene_spans(&self) -> Vec<(f32, f32)> {
        self.scenes.iter().map(|(_, s, e)| (*s, *e)).collect()
    }

    /// Signature section before the first scene (None when absent)
    pub fn signature_span(&self) -> Option<(f32, f32)> {
        self.signature
    }

    /// Index of the scene to draw at time `t`. The scene with start ≤ t < end; 0 before the first scene starts (signature); the last scene after the end.
    pub fn scene_at(&self, t: f32) -> usize {
        if let Some(i) = self.scenes.iter().position(|(_, s, e)| *s <= t && t < *e) {
            return i;
        }
        match self.scenes.first() {
            Some((_, s, _)) if t < *s => 0,
            _ => self.scenes.len().saturating_sub(1),
        }
    }

    /// Converts a sentence-based time to seconds. Unknown sentences are caught during validation, so they count as 0 seconds here.
    /// A word reference is sentence start + word start + offset. `build` has already rejected references whose word cannot be found.
    pub fn resolve(&self, r: &TimeRef) -> f32 {
        let base = match (&r.line, r.anchor) {
            (_, Anchor::Beat(n)) => self.grid.map_or(f32::NAN, |grid| grid.time(n)),
            (Some(id), Anchor::Start) => self
                .lines
                .iter()
                .find(|l| &l.id == id)
                .map_or(0.0, |l| l.start),
            (Some(id), Anchor::End) => self
                .lines
                .iter()
                .find(|l| &l.id == id)
                .map_or(0.0, |l| l.end),
            _ => 0.0,
        };
        let word = match (&r.line, &r.word) {
            (Some(id), Some(w)) => self
                .words
                .get(id)
                .and_then(|(n, lw)| words::locate(n, lw, w))
                .unwrap_or(0.0),
            _ => 0.0,
        };
        self.maybe_snap(r, base + word + r.offset)
    }

    fn maybe_snap(&self, r: &TimeRef, t: f32) -> f32 {
        if r.snap
            && let Some(grid) = self.grid
        {
            return grid.nearest(t, self.total);
        }
        t
    }

    fn check_beat(&self, r: &TimeRef) -> Result<()> {
        if r.snap || matches!(r.anchor, Anchor::Beat(_)) {
            let grid = self
                .grid
                .ok_or_else(|| Error::Timeline(format!("{r} needs beat_grid")))?;
            if let Anchor::Beat(n) = r.anchor {
                let t = grid.time(n);
                if n == 0 || t > self.total || !(0.0..=self.total).contains(&(t + r.offset)) {
                    return Err(Error::Timeline(format!("{r} is outside the episode")));
                }
            }
        }
        Ok(())
    }

    pub fn beat_offsets(&self, ep: &Episode) -> Vec<crate::beats::Offset> {
        let Some(grid) = self.grid else {
            return Vec::new();
        };
        crate::validate::all_refs(ep)
            .into_iter()
            .filter(|(path, _)| path.ends_with(".at"))
            .map(|(path, r)| {
                let time = self.resolve(&r);
                let ms = ((time - grid.nearest(time, self.total)) * 1000.).round() as i64;
                crate::beats::Offset {
                    path,
                    ms,
                    off_beat: ms.unsigned_abs() > 40,
                }
            })
            .collect()
    }

    /// Resolves a time reference from outside the episode (`vengine frame --at`) to seconds. Unlike `resolve`, a missing sentence or word
    /// is reported as a validation error instead of 0 seconds. For word references, the words file is read again if `build` did not read that sentence.
    pub fn resolve_checked(&self, ep: &Episode, audio_dir: &Path, r: &TimeRef) -> Result<f32> {
        self.check_beat(r)?;
        let Some(id) = &r.line else {
            return Ok(self.resolve(r));
        };
        if !self.lines.iter().any(|l| &l.id == id) {
            return Err(Error::Validation(vec![format!(
                "{r}: unknown sentence id {id}"
            )]));
        }
        let Some(w) = &r.word else {
            return Ok(self.resolve(r));
        };
        let narration = ep
            .lines
            .iter()
            .find(|l| &l.id == id)
            .map(|l| l.narration.clone())
            .unwrap_or_default();
        let lw = match self.words.get(id) {
            Some((_, lw)) => lw.clone(),
            None => {
                let p = words::path(audio_dir, id);
                match words::load(audio_dir, id)? {
                    None => {
                        return Err(Error::Validation(vec![format!(
                            "{r} — sentence {id} has no word timing file {}. Run `vengine narration words <episode> {id}` first",
                            p.display()
                        )]));
                    }
                    Some(_) if words::is_stale(audio_dir, id) => {
                        return Err(Error::Validation(vec![format!(
                            "{r} — word timing file {} is older than {id}.wav. Run `vengine narration words <episode> {id}` again",
                            p.display()
                        )]));
                    }
                    Some(lw) => lw,
                }
            }
        };
        let at = words::locate(&narration, &lw, w).ok_or_else(|| {
            Error::Validation(vec![format!(
                "{r}: word not found in the script of sentence {id} or in the whisper words (occurrence #{}). Script: {narration} / whisper words: {}",
                w.nth,
                words::listing(&lw)
            )])
        })?;
        let base = self
            .lines
            .iter()
            .find(|l| &l.id == id)
            .map_or(0.0, |l| l.start);
        Ok(self.maybe_snap(r, base + at + r.offset))
    }

    /// The span a scene takes. Finds the scene by its first sentence id (title has no sentence, and only one such scene is allowed).
    pub fn scene_span(&self, scene: &Scene) -> (f32, f32) {
        let key = if scene.kind == "title" && scene.lines.is_empty() {
            None
        } else {
            scene.lines.first()
        };
        self.scenes
            .iter()
            .find(|(k, _, _)| k.as_ref() == key)
            .map_or((0.0, self.total), |(_, s, e)| (*s, *e))
    }
}

/// Reads the words files of sentences with word references and checks every reference.
/// A missing words file, one older than the WAV, and a missing word are collected and returned as validation errors (exit code 2). They never silently become 0 seconds.
fn load_word_refs(ep: &Episode, audio_dir: &Path) -> Result<HashMap<String, (String, LineWords)>> {
    let refs: Vec<(String, TimeRef)> = crate::time_refs(ep)
        .into_iter()
        .filter(|(_, t)| t.word.is_some())
        .collect();
    let mut loaded: HashMap<String, (String, LineWords)> = HashMap::new();
    let mut errs = Vec::new();
    let mut bad_lines: Vec<String> = Vec::new();
    for (place, t) in &refs {
        let (Some(id), Some(w)) = (&t.line, &t.word) else {
            continue;
        };
        if !ep.lines.iter().any(|l| &l.id == id) || bad_lines.contains(id) {
            continue;
        }
        if !loaded.contains_key(id) {
            let p = words::path(audio_dir, id);
            match words::load(audio_dir, id)? {
                None => {
                    errs.push(format!(
                        "{place}: {t} — sentence {id} has no word timing file {}. Run `vengine narration words <episode>` first",
                        p.display()
                    ));
                    bad_lines.push(id.clone());
                    continue;
                }
                Some(_) if words::is_stale(audio_dir, id) => {
                    errs.push(format!(
                        "{place}: {t} — word timing file {} is older than {id}.wav (the WAV was made again). Run `vengine narration words <episode> {id}` again",
                        p.display()
                    ));
                    bad_lines.push(id.clone());
                    continue;
                }
                Some(lw) => {
                    let narration = ep
                        .lines
                        .iter()
                        .find(|l| &l.id == id)
                        .map(|l| l.narration.clone())
                        .unwrap_or_default();
                    loaded.insert(id.clone(), (narration, lw));
                }
            }
        }
        let (narration, lw) = &loaded[id];
        if words::locate(narration, lw, w).is_none() {
            errs.push(format!(
                "{place}: {t}: word not found in the script of sentence {id} or in the whisper words (occurrence #{}). Script: {narration} / whisper words: {}",
                w.nth,
                words::listing(lw)
            ));
        }
    }
    if errs.is_empty() {
        Ok(loaded)
    } else {
        Err(Error::Validation(errs))
    }
}

/// 48kHz mono narration track. Length = total×48000, with each sentence placed at its start.
pub fn narration_track(ep: &Episode, tl: &Timeline, audio_dir: &Path) -> Result<Vec<f32>> {
    let mut out = vec![0.0f32; (tl.total * crate::wav::SAMPLE_RATE_HZ as f32).round() as usize];
    let mut next_sample = None;
    for (l, span) in ep.lines.iter().zip(&tl.lines) {
        let db = ep
            .audio
            .narration_gain_db
            .get(&l.id)
            .copied()
            .unwrap_or_default();
        let gain = 10.0_f32.powf(db / 20.0);
        let samples = wav::read_mono48(&audio_dir.join(format!("{}.wav", l.id)))?;
        let at = next_sample
            .unwrap_or_else(|| (span.start * crate::wav::SAMPLE_RATE_HZ as f32).round() as usize);
        if ep.timing.added_gap() == 0.0 {
            next_sample = Some(at + samples.len());
            if at + samples.len() > out.len() {
                out.resize(at + samples.len(), 0.0);
            }
        }
        for (i, s) in samples.iter().enumerate() {
            if let Some(o) = out.get_mut(at + i) {
                *o = *s * gain;
            }
        }
    }
    Ok(out)
}
