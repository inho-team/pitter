use super::{Clip, Result, Transcript, invalid, us};
use serde_json::{Value, json};

pub const OUTLINE_PAGE_BYTES: usize = 40_000;
const MAX_SENTENCE_WORDS: usize = 40;
const PAUSE_SEC: f32 = 0.6;

/// Clip boundaries also split sentences when an edit jumps forward or backward.
/// The cursor is in playback time, even if the same passage appears twice.
pub(super) fn sentences(record: &Transcript, clips: &[Clip], from_sec: f64) -> Result<Value> {
    if !from_sec.is_finite() || from_sec < 0. {
        return Err(invalid("invalid outline cursor"));
    }
    let from = (from_sec * 1_000_000.).round() as u64;
    let mut offset = 0u64;
    let mut sentences = Vec::new();
    let mut bytes = 128; // Envelope, transcript id and cursor.
    let words = &record.words;
    for (index, c) in clips.iter().enumerate() {
        let end = offset
            .checked_add(c.end_us - c.start_us)
            .ok_or_else(|| invalid("timeline too long"))?;
        if end <= from {
            offset = end;
            continue;
        }
        let mut first = words.partition_point(|w| us(w.start) < c.start_us);
        let stop = words.partition_point(|w| us(w.end) <= c.end_us);
        while first < stop {
            let mut last = first;
            while last + 1 < stop
                && last + 1 - first < MAX_SENTENCE_WORDS
                && !words[last]
                    .text
                    .trim_end()
                    .ends_with(['.', '!', '?', '。', '！', '？'])
                && words[last + 1].start - words[last].end < PAUSE_SEC
            {
                last += 1
            }
            let start = offset + (us(words[first].start) - c.start_us);
            if start >= from {
                let text = words[first..=last]
                    .iter()
                    .map(|w| w.text.trim())
                    .collect::<Vec<_>>()
                    .join(" ");
                let row = json!({"clip":index,"firstWord":first,"endWord":last+1,"startUs":start,"endUs":offset+(us(words[last].end)-c.start_us),"text":text});
                bytes += serde_json::to_vec(&row)?.len() + 1;
                if bytes > OUTLINE_PAGE_BYTES {
                    if sentences.is_empty() {
                        return Err(invalid("sentence exceeds outline page size"));
                    }
                    return Ok(
                        json!({"transcriptId":record.transcript_id,"sentences":sentences,"nextFromSec":start as f64/1_000_000.}),
                    );
                }
                sentences.push(row);
            }
            first = last + 1;
        }
        offset = end;
    }
    Ok(json!({"transcriptId":record.transcript_id,"sentences":sentences,"nextFromSec":null}))
}
