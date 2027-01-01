use super::{
    Project,
    layout::{Edit, Rate, Tracks},
    media::Media,
};
use std::{
    collections::{HashMap, HashSet},
    fmt::Write,
    path::Path,
};

#[derive(Default)]
struct Reels<'a> {
    names: HashMap<&'a str, String>,
    used: HashSet<String>,
}

impl<'a> Reels<'a> {
    fn assign(&mut self, url: &'a str, file: &str) -> &str {
        self.names.entry(url).or_insert_with(|| {
            let stem = Path::new(file)
                .file_stem()
                .and_then(|s| s.to_str())
                .unwrap_or_default();
            let mut prefix: String = stem
                .chars()
                .filter(char::is_ascii_alphanumeric)
                .take(8)
                .map(|c| c.to_ascii_uppercase())
                .collect();
            if prefix.is_empty() {
                prefix = "REEL".into();
            }
            let base = format!("{prefix:X<8}");
            let mut name = base.clone();
            let mut n = 1;
            while !self.used.insert(name.clone()) {
                let suffix = n.to_string();
                name = format!("{}{suffix}", &base[..8 - suffix.len()]);
                n += 1;
            }
            name
        })
    }
}

fn stamp(mut frames: u64, rate: Rate, drop: bool) -> String {
    let fps = rate.nominal();
    if drop {
        let skip = fps / 15;
        let minute = fps * 60 - skip;
        let ten = minute * 10 + skip;
        frames += skip * (9 * (frames / ten) + (frames % ten).saturating_sub(skip) / minute);
    }
    let secs = frames / fps;
    format!(
        "{:02}:{:02}:{:02}{}{:02}",
        secs / 3600 % 24,
        secs / 60 % 60,
        secs % 60,
        if drop { ';' } else { ':' },
        frames % fps
    )
}

pub(super) fn export(
    project: &Project,
    edits: &[Edit],
    sources: &[Media],
) -> Result<String, String> {
    let rate = project.fps;
    let drop = sources[0].drop_frame;
    if edits.len() > 999 || rate.nominal() > 99 || sources.iter().any(|m| m.drop_frame != drop) {
        return Err(
            "Use OTIO for mixed timecode modes, three-digit frame rates or more than 999 edits"
                .into(),
        );
    }
    let mode = if drop { "DROP FRAME" } else { "NON-DROP FRAME" };
    let mut output = format!("TITLE: EDIT\nFCM: {mode}\n\n");
    let mut reels = Reels::default();
    let tc = |n| stamp(n, rate, drop);
    for (i, ((c, e), m)) in project.clips.iter().zip(edits).zip(sources).enumerate() {
        let reel = reels.assign(&m.url, &c.file);
        let channels = Tracks::select(c, m.channels)?.code();
        let first = m.tc + e.source;
        let length = c.source_frames(e).round() as u64;
        if length == 0 {
            return Err("EDL requires at least one source frame per edit".into());
        }
        let event = i + 1;
        writeln!(
            output,
            "{event:03}  {reel} {channels:<5} C        {} {} {} {}",
            tc(first),
            tc(first + length),
            tc(e.start),
            tc(e.end)
        )
        .map_err(|e| e.to_string())?;
        if c.speed != 1. {
            let fps = c.speed * rate.num as f64 / rate.den as f64;
            output.push_str(&format!("M2   {reel}  {fps:.3}  {}\n", tc(first)));
        }
        let transition = c
            .transition
            .as_deref()
            .or((c.overlap_us > 0).then_some("Dissolve"));
        for (label, text) in [
            ("FROM CLIP NAME", Some(c.name.as_deref().unwrap_or(&c.file))),
            ("SOURCE FILE", Some(c.file.as_str())),
            ("TRANSITION", transition),
        ] {
            if let Some(text) = text {
                if text.chars().any(char::is_control) {
                    return Err("Use single-line EDL comments".into());
                }
                output.push_str(&format!("* {label}: {text}\n"));
            }
        }
        output.push('\n');
    }
    Ok(output.replace('\n', "\r\n"))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn drop_frame_minutes_and_linked_channels() -> Result<(), String> {
        let rate = Rate {
            num: 30000,
            den: 1001,
        };
        assert_eq!(stamp(1799, rate, true), "00:00:59;29");
        assert_eq!(stamp(1800, rate, true), "00:01:00;02");
        assert_eq!(stamp(17982, rate, true), "00:10:00;00");
        let mut clip: super::super::Clip =
            serde_json::from_str(r#"{"file":"x","durationUs":1}"#).map_err(|e| e.to_string())?;
        for (n, code) in [(0, "V"), (1, "B"), (2, "AA/V")] {
            assert_eq!(Tracks::select(&clip, n)?.code(), code);
        }
        for code in ["A", "A2", "AA", "V", "B", "AA/V", "A2/V"] {
            clip.tracks = Some(code.into());
            assert_eq!(Tracks::select(&clip, 2)?.code(), code);
        }
        assert!(Tracks::select(&clip, 1).is_err());
        Ok(())
    }
}
