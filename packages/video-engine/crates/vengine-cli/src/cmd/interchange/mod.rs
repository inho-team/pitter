mod edl;
mod layout;
mod media;
mod otio;
mod xml;

use layout::{Clip, Rate};
use serde::Deserialize;
use serde_json::json;
use std::{
    fs::{self, OpenOptions},
    io::{ErrorKind, Write},
    path::Path,
};

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Project {
    fps: Rate,
    #[serde(default)]
    markers: Vec<Marker>,
    clips: Vec<Clip>,
    #[serde(default)]
    subtitles: Vec<Vec<Cue>>,
    #[serde(default)]
    effects: Vec<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Marker {
    at_us: u64,
    comment: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Cue {
    start_us: u64,
    end_us: u64,
    text: String,
}

fn notes(project: &Project) -> Result<Vec<&'static str>, String> {
    let mut notes = Vec::new();
    for effect in project
        .effects
        .iter()
        .chain(project.clips.iter().flat_map(|c| &c.effects))
    {
        let note = match effect.as_str() {
            "normalize" => "Reapply loudness normalization in the editor.",
            "mute" => "Reapply track mutes in the editor.",
            "letterbox" => "Set the letterbox background again in the editor.",
            _ => {
                return Err(format!(
                    "Cannot represent {effect}. Export MP4 to preserve this effect."
                ));
            }
        };
        if !notes.contains(&note) {
            notes.push(note);
        }
    }
    if project.clips.iter().any(|c| c.overlap_us != 0) {
        notes.push("Overlaps become centered cuts. Reapply dissolves in the editor or export MP4.");
    }
    Ok(notes)
}

fn stamp(ms: u64) -> String {
    format!(
        "{:02}:{:02}:{:02},{:03}",
        ms / 3600000,
        ms / 60000 % 60,
        ms / 1000 % 60,
        ms % 1000
    )
}

fn subtitle(track: &[Cue]) -> Result<String, String> {
    let mut s = String::new();
    for (i, c) in track.iter().enumerate() {
        let text = c.text.replace("\r\n", "\n");
        if c.end_us > 86_400_000_000
            || c.end_us <= c.start_us
            || text.trim().is_empty()
            || text.contains(['\r', '\0'])
            || text.lines().any(|l| l.trim().is_empty())
        {
            return Err("Invalid subtitle cue".into());
        }
        s.push_str(&format!(
            "{}\n{} --> {}\n{}\n\n",
            i + 1,
            stamp(c.start_us / 1000),
            stamp(c.end_us.div_ceil(1000)),
            text.trim_end()
        ));
    }
    Ok(s)
}

// Only generated single-component names reach create_new. Existing symlinks count as collisions.
fn save(root: &Path, stem: &str, extension: &str, body: &str) -> Result<String, String> {
    for n in 0..10000 {
        let name = if n == 0 {
            format!("{stem}.{extension}")
        } else {
            format!("{stem}-{n}.{extension}")
        };
        let path = root.join(&name);
        if path.parent() != Some(root) {
            return Err("Invalid export path".into());
        }
        match OpenOptions::new().write(true).create_new(true).open(path) {
            Ok(mut f) => {
                f.write_all(body.as_bytes()).map_err(|e| e.to_string())?;
                return Ok(name);
            }
            Err(e) if e.kind() == ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(e.to_string()),
        }
    }
    Err("Choose a workspace with fewer existing exports".into())
}

pub(crate) fn run(edit: &Path, format: &str) -> Result<(), String> {
    let root = std::env::current_dir()
        .and_then(fs::canonicalize)
        .map_err(|e| e.to_string())?;
    let edit = edit.canonicalize().map_err(|e| e.to_string())?;
    if !edit.starts_with(&root) || !edit.is_file() {
        return Err("Choose a project in the workspace".into());
    }
    let root = edit.parent().ok_or("Missing project folder")?;
    let project: Project = serde_json::from_slice(&fs::read(&edit).map_err(|e| e.to_string())?)
        .map_err(|e| format!("Check the edit list or export MP4. {e}"))?;
    let notes = notes(&project)?;
    if format != "otio" && !project.markers.is_empty() {
        return Err("Choose OTIO to export timeline markers".into());
    }
    if matches!(format, "xmeml" | "fcpxml")
        && project.clips.iter().any(|c| {
            c.speed != 1. || c.name.is_some() || c.transition.is_some() || c.tracks.is_some()
        })
    {
        return Err(
            "Choose EDL or OTIO for speed, clip names, transition notes or channel selection"
                .into(),
        );
    }
    let rate = project.fps;
    let edits = layout::layout(rate, &project.clips)?;
    let mut sources: Vec<media::Media> = Vec::new();
    let mut probed = std::collections::HashMap::new();
    for (clip, e) in project.clips.iter().zip(&edits) {
        let m = match probed.entry(&clip.file) {
            std::collections::hash_map::Entry::Occupied(entry) => entry.into_mut(),
            std::collections::hash_map::Entry::Vacant(entry) => {
                entry.insert(media::probe(root, &clip.file, rate)?)
            }
        };
        if e.source + clip.source_frames(e).ceil() as u64 > m.frames
            || sources
                .first()
                .is_some_and(|s| s.width != m.width || s.height != m.height)
        {
            return Err("Check source bounds and matching frame sizes or export MP4".into());
        }
        sources.push(m.clone());
    }
    let (extension, body) = match format {
        "xmeml" => ("xml", xml::xmeml(rate, &edits, &sources)),
        "fcpxml" => ("fcpxml", xml::fcpxml(rate, &edits, &sources)),
        "edl" => ("edl", edl::export(&project, &edits, &sources)?),
        "otio" => ("otio", otio::export(&project, &edits, &sources)?),
        _ => return Err("Unknown interchange format".into()),
    };
    let tracks = project
        .subtitles
        .iter()
        .map(|t| subtitle(t))
        .collect::<Result<Vec<_>, _>>()?;
    let mut subtitles = Vec::new();
    for (i, s) in tracks.iter().enumerate() {
        subtitles.push(save(root, &format!("edit-{}", i + 1), "srt", s)?);
    }
    let project = save(root, "edit", extension, &body)?;
    println!(
        "{}",
        json!({"project":project,"subtitles":subtitles,"notes":notes})
    );
    Ok(())
}
