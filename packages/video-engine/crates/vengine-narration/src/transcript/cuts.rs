use super::{Clip, Result, Transcript, invalid, us};
use serde::{Deserialize, Serialize};
use std::path::Path;

const MIN_KEEP_US: u64 = 50_000;
const STEP: u64 = 10_000;

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Edit {
    pub transcript_id: String,
    pub before: Vec<Clip>,
    pub after: Vec<Clip>,
}

impl Edit {
    pub fn undo(&self, current: &[Clip]) -> Result<Vec<Clip>> {
        if current != self.after {
            return Err(invalid("timeline changed since the cut"));
        }
        Ok(self.before.clone())
    }
}

// Peak amplitudes in ten-millisecond windows. Use the middle of the nearest
// quiet run, never a point inside a neighboring word.
fn snap(levels: &[f32], lo: u64, hi: u64, edge: u64) -> u64 {
    let begin = lo.max(edge.saturating_sub(900_000)).div_ceil(STEP) as usize;
    let end = (hi.min(edge + 900_000) / STEP).min(levels.len() as u64) as usize;
    let mut i = begin;
    let mut best = None;
    while i < end {
        if levels[i] > 0.01 {
            i += 1;
            continue;
        }
        let first = i;
        while i < end && levels[i] <= 0.01 {
            i += 1
        }
        let center = (first + i) as u64 * STEP / 2;
        if best.is_none_or(|t: u64| t.abs_diff(edge) > center.abs_diff(edge)) {
            best = Some(center)
        }
    }
    best.unwrap_or(edge)
}

fn merge(mut ranges: Vec<[usize; 2]>, count: usize) -> Result<Vec<[usize; 2]>> {
    if ranges.is_empty() || ranges.iter().any(|&[a, b]| a >= b || b > count) {
        return Err(invalid("expected nonempty half-open word ranges"));
    }
    ranges.sort_unstable();
    let mut out: Vec<[usize; 2]> = Vec::new();
    for [a, b] in ranges {
        if let Some(last) = out.last_mut().filter(|r| r[1] >= a) {
            last[1] = last[1].max(b)
        } else {
            out.push([a, b])
        }
    }
    Ok(out)
}

pub(super) fn plan_word_cut_in_pauses(
    record: &Transcript,
    media: &Path,
    before: Vec<Clip>,
    index: usize,
    ranges: Vec<[usize; 2]>,
) -> Result<Edit> {
    let clip = *before.get(index).ok_or_else(|| invalid("missing clip"))?;
    let words = &record.words;
    let ranges = merge(ranges, words.len())?;
    if ranges
        .iter()
        .any(|&[a, b]| us(words[a].start) < clip.start_us || us(words[b - 1].end) > clip.end_us)
    {
        return Err(invalid("word range outside selected clip"));
    }
    let levels: Vec<f32> = vengine_core::read_mono48(media)?
        .chunks(480)
        .map(|chunk| chunk.iter().fold(0f32, |max, x| max.max(x.abs())))
        .collect();
    let mut after = before[..index].to_vec();
    let mut cursor = clip.start_us;
    for [a, b] in ranges {
        let start = us(words[a].start);
        let end = us(words[b - 1].end);
        let lo = if a == 0 {
            clip.start_us
        } else {
            us(words[a - 1].end).max(clip.start_us)
        };
        let hi = words
            .get(b)
            .map_or(clip.end_us, |w| us(w.start).min(clip.end_us));
        let left = snap(&levels, lo, start, start);
        if left >= cursor + MIN_KEEP_US {
            after.push(Clip {
                start_us: cursor,
                end_us: left,
            })
        }
        cursor = snap(&levels, end, hi, end);
    }
    if clip.end_us >= cursor + MIN_KEEP_US {
        after.push(Clip {
            start_us: cursor,
            end_us: clip.end_us,
        })
    }
    after.extend_from_slice(&before[index + 1..]);
    Ok(Edit {
        transcript_id: record.transcript_id.clone(),
        before,
        after,
    })
}
