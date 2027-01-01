use std::path::{Component, Path, PathBuf};

use serde_json::Value;
use vengine_core::{Anchor, Aspect, Episode, Error, Question, TimeRef};
use vengine_render::{Failure, validate::validate_episode};

type Result<T> = std::result::Result<T, Error>;

#[derive(Clone, Copy, PartialEq)]
enum Side {
    Before,
    After,
}

struct Range {
    ids: Vec<String>,
    from: usize,
    to: usize,
    all: Vec<String>,
}

impl Range {
    /// Locate sentence id relative to the selected interval.
    fn side(&self, id: &str) -> Option<Side> {
        let i = self.all.iter().position(|x| x == id)?;
        if i < self.from {
            Some(Side::Before)
        } else if i > self.to {
            Some(Side::After)
        } else {
            None
        }
    }

    /// Move an excluded time reference t to the nearest retained boundary.
    fn clamp(&self, t: &TimeRef) -> Option<TimeRef> {
        let id = t.line.as_deref()?;
        match self.side(id)? {
            Side::Before => Some(TimeRef::at_line(&self.ids[0], Anchor::Start, 0.0)),
            Side::After => Some(TimeRef::at_line(
                &self.ids[self.ids.len() - 1],
                Anchor::End,
                0.0,
            )),
        }
    }
}

/// Adjust time references inside JSON value v to fit range r.
fn clamp_value(v: &mut Value, r: &Range) {
    match v {
        Value::String(s) => {
            if let Some(c) = s.parse::<TimeRef>().ok().and_then(|t| r.clamp(&t)) {
                *s = c.to_string();
            }
        }
        Value::Array(a) => a.iter_mut().for_each(|x| clamp_value(x, r)),
        Value::Object(o) => o.values_mut().for_each(|x| clamp_value(x, r)),
        _ => {}
    }
}

/// Keep the active cut at the start of range r and remove later cuts outside it from body.
fn trim_cuts(body: &mut Value, r: &Range) {
    let Some(cuts) = body.get_mut("cuts").and_then(Value::as_array_mut) else {
        return;
    };
    let side = |c: &Value| -> Option<Side> {
        c.get("at")
            .and_then(Value::as_str)
            .and_then(|s| s.parse::<TimeRef>().ok())
            .and_then(|t| t.line.as_deref().and_then(|id| r.side(id)))
    };
    let last_before = cuts.iter().rposition(|c| side(c) == Some(Side::Before));
    let start = TimeRef::at_line(&r.ids[0], Anchor::Start, 0.0).to_string();
    let starts_at_range = cuts
        .iter()
        .any(|c| side(c).is_none() && c.get("at").and_then(Value::as_str) == Some(start.as_str()));
    let kept: Vec<Value> = cuts
        .iter()
        .enumerate()
        .filter(|(i, c)| match side(c) {
            Some(Side::Before) => Some(*i) == last_before && !starts_at_range,
            Some(Side::After) => false,
            None => true,
        })
        .map(|(_, c)| c.clone())
        .collect();
    *cuts = kept;
}

/// Match the orbit camera's short-axis framing for centered subjects. Preserve eye,
/// target and perspective. The old vertical extent becomes the new horizontal extent.
fn portrait_camera(body: &mut Value) {
    fn adapt(key: &mut Value) {
        let ratio = 16. / 9.;
        if let Some(fov) = key["fov_y"].as_f64() {
            let half = (fov.to_radians() * 0.5).tan() * ratio;
            key["fov_y"] = Value::from((2. * half.atan().to_degrees()).min(160.));
        }
        if let Some(height) = key["ortho_height"].as_f64() {
            key["ortho_height"] = Value::from((height * ratio).min(2e6));
        }
    }
    if let Some(camera) = body.get_mut("camera") {
        adapt(camera);
    }
    if let Some(keys) = body
        .pointer_mut("/camera_path/keys")
        .and_then(Value::as_array_mut)
    {
        for key in keys {
            adapt(key);
        }
    }
}

/// Select lines between IDs from and to in episode ep and retime the retained scenes and audio.
fn derive_vertical(ep: &Episode, from: &str, to: &str) -> Result<Episode> {
    let all: Vec<String> = ep.lines.iter().map(|l| l.id.clone()).collect();
    let pos = |id: &str| all.iter().position(|x| x == id);
    let mut bad = Vec::new();
    for id in [from, to] {
        if pos(id).is_none() {
            bad.push(format!("Unknown sentence id: {id}"));
        }
    }
    let (Some(fi), Some(ti)) = (pos(from), pos(to)) else {
        return Err(Error::Validation(bad));
    };
    if fi > ti {
        return Err(Error::Validation(vec![format!(
            "--from {from} comes after --to {to}"
        )]));
    }
    let range = Range {
        ids: all[fi..=ti].to_vec(),
        from: fi,
        to: ti,
        all,
    };

    let mut out = ep.clone();
    out.format.aspect = Aspect::Tall;
    out.lines = ep.lines[fi..=ti].to_vec();
    if ep.lines.iter().any(|l| l.question.is_some()) {
        for (i, l) in out.lines.iter_mut().enumerate() {
            l.question = (i == 0).then_some(Question::Main);
        }
    }

    let last_line = ti == ep.lines.len() - 1;
    let n = ep.scenes.len();
    out.scenes.clear();
    for (i, sc) in ep.scenes.iter().enumerate() {
        let mut sc = sc.clone();
        if sc.kind == "title" {
            if !(last_line && i == n - 1) {
                continue;
            }
        } else {
            sc.lines.retain(|l| range.ids.contains(l));
            if sc.lines.is_empty() {
                continue;
            }
        }
        if sc.kind == "model3d" && ep.format.aspect == Aspect::Wide {
            portrait_camera(&mut sc.body);
        }
        trim_cuts(&mut sc.body, &range);
        clamp_value(&mut sc.body, &range);
        out.scenes.push(sc);
    }
    out.timing.lead_in = 0.0;
    out.timing.outro = 0.0;
    if let Some(first) = out.scenes.first_mut() {
        first.signature = false;
        if let Some(b) = first.body.as_object_mut() {
            b.remove("transition");
        }
    }

    for scene in out.scenes.iter_mut().skip(1) {
        if let Some(body) = scene.body.as_object_mut() {
            body.entry("transition")
                .or_insert_with(|| serde_json::json!({"type":"dissolve", "dur":0.4}));
        }
    }

    out.overlays.clear();
    for o in &ep.overlays {
        let side = |k: &str| {
            o.get(k)
                .and_then(|v| v.as_str())
                .and_then(|s| s.parse::<TimeRef>().ok())
                .and_then(|t| t.line.as_deref().and_then(|id| range.side(id)))
        };
        let (at, until) = (side("at"), side("until"));
        let has_until = o.get("until").is_some();
        let gone = match (at, until) {
            (Some(a), Some(u)) => a == u,
            (Some(Side::After), None) => !has_until,
            _ => false,
        };
        if gone {
            continue;
        }
        let mut o = o.clone();
        clamp_value(&mut o, &range);
        out.overlays.push(o);
    }

    out.audio.sfx.retain(|s| {
        s.at.line
            .as_deref()
            .is_none_or(|id| range.side(id).is_none())
    });
    let trim = |b: &mut vengine_core::Bgm| {
        let side = |t: &TimeRef| t.line.as_deref().and_then(|id| range.side(id));
        if side(&b.from).is_some() && side(&b.from) == side(&b.to) {
            return false;
        }
        if let Some(c) = range.clamp(&b.from) {
            b.from = c;
        }
        if let Some(c) = range.clamp(&b.to) {
            b.to = c;
        }
        true
    };
    if out.audio.bgm.as_mut().is_some_and(|b| !trim(b)) {
        out.audio.bgm = None;
    }
    out.audio.ambience.retain_mut(trim);
    Ok(out)
}

/// Remove redundant path components in absolute path p.
fn normalize(p: &Path) -> PathBuf {
    let mut out = PathBuf::new();
    for c in p.components() {
        match c {
            Component::CurDir => {}
            Component::ParentDir => {
                if !out.pop() {
                    out.push("..");
                }
            }
            c => out.push(c.as_os_str()),
        }
    }
    out
}

/// Express absolute target relative to absolute directory from_dir.
fn relative_path(from_dir: &Path, target: &Path) -> PathBuf {
    let (a, b) = (normalize(from_dir), normalize(target));
    let (ac, bc): (Vec<_>, Vec<_>) = (a.components().collect(), b.components().collect());
    let common = ac.iter().zip(&bc).take_while(|(x, y)| x == y).count();
    let mut out = PathBuf::new();
    for _ in common..ac.len() {
        out.push("..");
    }
    for c in &bc[common..] {
        out.push(c.as_os_str());
    }
    if out.as_os_str().is_empty() {
        PathBuf::from(".")
    } else {
        out
    }
}

/// Write the inclusive from/to selection of episode to a new JSON file out.
/// Optional audio overrides the source recording folder.
pub(crate) fn run(
    episode: &Path,
    from: &str,
    to: &str,
    out: &Path,
    audio: Option<PathBuf>,
) -> std::result::Result<(), Failure> {
    use std::io::Write;
    if out.extension().is_none_or(|ext| ext != "json") {
        return Err(Failure::Validation(vec![
            "The output must be a .json file.".into(),
        ]));
    }
    let ep: Episode =
        serde_json::from_slice(&vengine_core::read_episode_bytes(episode).map_err(Error::from)?)
            .map_err(Error::from)?;
    validate_episode(&ep)?;
    let mut short = derive_vertical(&ep, from, to)?;
    validate_episode(&short)?;
    let paths = ep.paths(&std::fs::canonicalize(episode).map_err(Error::from)?);
    let audio = match audio {
        Some(p) => std::fs::canonicalize(p).map_err(Error::from)?,
        None => paths.audio_dir,
    };
    let parent = vengine_core::episode_dir(out);
    std::fs::create_dir_all(&parent).map_err(Error::from)?;
    let dir = std::fs::canonicalize(parent).map_err(Error::from)?;
    short.audio_dir = Some(relative_path(&dir, &audio));
    short.base_dir = Some(relative_path(&dir, &paths.base_dir));
    let data = serde_json::to_vec_pretty(&short).map_err(Error::from)?;
    let mut file = std::fs::File::create_new(out)
        .map_err(|e| Failure::Other(format!("Cannot create {}: {e}", out.display())))?;
    file.write_all(&data).map_err(Error::from)?;
    println!(
        "{}",
        serde_json::json!({"out":out,"lines":short.lines.len(),"scenes":short.scenes.len()})
    );
    Ok(())
}

#[cfg(test)]
mod camera_tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn fixed_and_animated_cameras_keep_the_short_axis_framing() {
        let mut body = json!({"camera":{"ortho_height":90.}, "camera_path":{"keys":[
            {"time":0,"eye":[10,20,30],"fov_y":45.},{"time":1,"fov_y":159.}
        ]}});
        portrait_camera(&mut body);
        assert_eq!(body["camera"]["ortho_height"], 160.);
        let key = &body["camera_path"]["keys"][0];
        assert_eq!(key["eye"], json!([10, 20, 30]));
        let angle = key["fov_y"].as_f64().unwrap();
        assert!(
            ((angle.to_radians() / 2.).tan() * 9. / 16. - 22.5_f64.to_radians().tan()).abs() < 1e-6
        );
        assert_eq!(body["camera_path"]["keys"][1]["fov_y"], 160.);
        let orbit = json!({"camera":{"azimuth":[-60,-25],"zoom":[1.,1.]}});
        let mut unchanged = orbit.clone();
        portrait_camera(&mut unchanged);
        assert_eq!(unchanged, orbit);
    }
}
