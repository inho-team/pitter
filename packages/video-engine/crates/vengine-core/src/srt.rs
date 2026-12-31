use std::fmt::Write;
use std::path::Path;

use serde::{Deserialize, Serialize};

use crate::{Episode, Error, Result, Timeline, words};

#[derive(Clone, Copy)]
pub enum Format {
    Srt,
    Vtt,
}

pub fn format_timestamp(ms: f64, format: Format) -> Result<String> {
    if !ms.is_finite() || ms < 0.0 || ms.round() >= u64::MAX as f64 {
        return Err(Error::Timeline("Invalid subtitle time".into()));
    }
    let ms = ms.round() as u64;
    let separator = match format {
        Format::Srt => ',',
        Format::Vtt => '.',
    };
    Ok(format!(
        "{:02}:{:02}:{:02}{separator}{:03}",
        ms / 3_600_000,
        ms / 60_000 % 60,
        ms / 1000 % 60,
        ms % 1000
    ))
}

/// Prefer a comma or a conjunction once the cue has enough text.
/// An indivisible token may exceed the budget but must never be truncated.
pub fn split(text: &str, language: &str) -> Vec<String> {
    let lang = language
        .split(['-', '_'])
        .next()
        .unwrap_or_default()
        .to_ascii_lowercase();
    let (min, max) = match lang.as_str() {
        "ko" | "ja" | "zh" => (20, 30),
        _ => (30, 45),
    };
    let tokens: Vec<_> = text.split_whitespace().collect();
    let mut rest = tokens.as_slice();
    let mut cues = Vec::new();
    while !rest.is_empty() {
        let mut width = 0;
        let mut preferred = None;
        let mut end = rest.len();
        for (i, word) in rest.iter().enumerate() {
            let next = width + usize::from(i > 0) + word.chars().count();
            if i > 0 && next > max {
                end = preferred.unwrap_or(i);
                break;
            }
            width = next;
            if width >= min
                && (word.ends_with([',', '，', '、'])
                    || rest.get(i + 1).is_some_and(|s| {
                        matches!(
                            s.to_ascii_lowercase().as_str(),
                            "and"
                                | "or"
                                | "but"
                                | "그리고"
                                | "그러나"
                                | "하지만"
                                | "또는"
                                | "そして"
                                | "しかし"
                                | "但是"
                                | "而且"
                        )
                    }))
            {
                preferred = Some(i + 1);
            }
        }
        cues.push(rest[..end].join(" "));
        rest = &rest[end..];
    }
    cues
}

#[derive(Default, Deserialize)]
struct Alignment {
    text: String,
    start: Option<f64>,
    end: Option<f64>,
    #[serde(default)]
    estimated: bool,
}

#[derive(Deserialize)]
struct Track {
    id: String,
    words: Vec<Alignment>,
    #[serde(default)]
    estimated: bool,
}

#[derive(Serialize, Debug)]
pub struct Cue {
    pub line: String,
    pub start_ms: f64,
    pub end_ms: f64,
    pub estimated: bool,
    #[serde(skip)]
    pub text: String,
}

fn alignment(dir: &Path, id: &str, tokens: &[&str]) -> Result<Vec<Alignment>> {
    let path = words::path(dir, id);
    let mut aligned: Vec<_> = tokens.iter().map(|_| Alignment::default()).collect();
    if !path.try_exists()? || words::is_stale(dir, id) {
        return Ok(aligned);
    }
    let track: Track = serde_json::from_slice(&std::fs::read(path)?)?;
    if track.id != id {
        return Ok(aligned);
    }
    // Match in order. A missing word must not shift the timing of later words.
    let mut offset = 0;
    let normalized: Vec<_> = tokens.iter().map(|w| words::normalize(w)).collect();
    for mut word in track.words {
        let key = words::normalize(&word.text);
        if key.is_empty() {
            continue;
        }
        if let Some(i) = normalized[offset..].iter().position(|t| *t == key) {
            offset += i;
            word.estimated |= track.estimated;
            aligned[offset] = word;
            offset += 1;
        }
    }
    Ok(aligned)
}

// Interpolate missing boundaries by character count between measured anchors.
// With just one anchor allow 250 ms per character, bounded by the sentence.
fn times(tokens: &[&str], aligned: &[Alignment], duration: f64) -> Result<Vec<f64>> {
    let mut points = Vec::new();
    let mut weight = 0;
    for (word, a) in tokens.iter().zip(aligned) {
        points.push((weight, a.start));
        weight += word.chars().count();
        points.push((weight, a.end));
    }
    let mut output = vec![0.0; points.len()];
    let mut left = 0;
    let mut start = 0.0;
    let mut base = 0;
    for right in 0..=points.len() {
        let (limit, time) = points
            .get(right)
            .copied()
            .unwrap_or((weight, Some(duration)));
        let Some(end) = time else { continue };
        if !end.is_finite() || end < 0.0 {
            return Err(Error::Timeline("Invalid word time".into()));
        }
        let end = end.min(duration);
        if end < start {
            return Err(Error::Timeline("Word times are out of order".into()));
        }
        let chars = (limit - base) as f64;
        let mut span = end - start;
        if (left == 0) != (right == points.len()) {
            span = span.min(chars * 0.25);
        }
        let origin = if left == 0 { end - span } else { start };
        for i in left..right {
            output[i] = origin + span * (points[i].0 - base) as f64 / chars.max(1.0);
        }
        if right < output.len() {
            output[right] = end;
        }
        left = right + 1;
        start = end;
        base = limit;
    }
    Ok(output)
}

pub fn cues(ep: &Episode, tl: &Timeline, audio: &Path, language: &str) -> Result<Vec<Cue>> {
    let mut output = Vec::new();
    for (index, span) in tl.lines.iter().enumerate() {
        let Some(line) = ep.lines.iter().find(|line| line.id == span.id) else {
            return Err(Error::Timeline("Missing subtitle line".into()));
        };
        let text = caption(ep, line);
        let tokens: Vec<_> = text.split_whitespace().collect();
        let aligned = alignment(audio, &line.id, &tokens)?;
        let stop = tl
            .lines
            .get(index + 1)
            .map_or(span.end, |next| next.start.min(span.end));
        let boundaries = times(&tokens, &aligned, f64::from(stop - span.start))?;
        let mut first = 0;
        for text in split(&text, language) {
            let end = first + text.split_whitespace().count();
            let at =
                |i: usize| (f64::from(span.start) + boundaries[i]).min(f64::from(stop)) * 1000.0;
            output.push(Cue {
                line: line.id.clone(),
                start_ms: at(first * 2),
                end_ms: at(end * 2 - 1),
                estimated: aligned[first..end]
                    .iter()
                    .any(|a| a.estimated || a.start.is_none() || a.end.is_none()),
                text,
            });
            first = end;
        }
    }
    Ok(output)
}

pub fn encode(cues: &[Cue], format: Format) -> Result<String> {
    let mut output = String::new();
    if matches!(format, Format::Vtt) {
        output.push_str("WEBVTT\n\n");
    }
    for (i, cue) in cues.iter().enumerate() {
        let start = format_timestamp(cue.start_ms, format)?;
        let end = format_timestamp(cue.end_ms, format)?;
        if cue.start_ms.round() >= cue.end_ms.round() {
            return Err(Error::Timeline(format!(
                "No subtitle duration for {}",
                cue.line
            )));
        }
        let text = match format {
            Format::Vtt => cue
                .text
                .replace('&', "&amp;")
                .replace('<', "&lt;")
                .replace('>', "&gt;"),
            Format::Srt => cue.text.clone(),
        };
        let _ = write!(output, "{}\n{start} --> {end}\n{text}\n\n", i + 1);
    }
    Ok(output)
}

fn caption(ep: &Episode, line: &crate::Line) -> String {
    let text = if line.caption.is_empty() {
        line.narration.clone()
    } else {
        line.caption.iter().map(|(t, _)| t.as_str()).collect()
    };
    match line.speaker.as_ref().and_then(|s| ep.speakers.get(s)) {
        Some(sp) => format!("[{}] {text}", sp.name),
        None => text,
    }
}

/// A subtitle shows from the start of its sentence until end + gap×0.6.
/// The text joins the caption pieces; when caption is empty, narration is used.
pub fn write_srt(ep: &Episode, tl: &Timeline, path: &Path) -> Result<()> {
    let mut s = String::new();
    let mut n = 0;
    for span in &tl.lines {
        let Some(line) = ep.lines.iter().find(|l| l.id == span.id) else {
            continue;
        };
        let text = caption(ep, line);
        n += 1;
        let end = span.end + ep.timing.added_gap() * 0.6;
        let _ = write!(
            s,
            "{n}\n{} --> {}\n{text}\n\n",
            format_timestamp(f64::from(span.start) * 1000.0, Format::Srt)?,
            format_timestamp(f64::from(end) * 1000.0, Format::Srt)?
        );
    }
    std::fs::write(path, s)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{Alignment, times};

    #[test]
    fn estimates_runs_between_and_beside_measured_words() {
        let tokens = ["a", "bb", "c", "ddd", "e", "ff"];
        let mut a: Vec<_> = tokens.iter().map(|_| Alignment::default()).collect();
        a[1].start = Some(0.5);
        a[1].end = Some(1.0);
        a[4].start = Some(3.0);
        a[4].end = Some(3.75);
        let result = times(&tokens, &a, 4.0).unwrap();
        assert_eq!(
            result,
            [
                0.25, 0.5, 0.5, 1.0, 1.0, 1.5, 1.5, 3.0, 3.0, 3.75, 3.75, 4.0
            ]
        );
        a[4].start = Some(0.2);
        assert!(times(&tokens, &a, 4.0).is_err());
    }

    #[test]
    fn missing_and_partial_anchors_never_reverse_time() {
        let tokens = ["a", "bc", "def"];
        for mask in 0..64 {
            let a: Vec<_> = (0..3)
                .map(|i| Alignment {
                    start: (mask & (1 << (2 * i)) != 0).then_some(i as f64),
                    end: (mask & (2 << (2 * i)) != 0).then_some(i as f64 + 0.75),
                    ..Default::default()
                })
                .collect();
            let t = times(&tokens, &a, 2.5).unwrap();
            assert!(
                t.windows(2)
                    .all(|w| 0.0 <= w[0] && w[0] <= w[1] && w[1] <= 2.5)
            );
        }
    }
}
