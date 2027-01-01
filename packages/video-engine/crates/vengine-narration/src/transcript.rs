//! A per-recording transcript, independent of the render document.
//! Word ranges are half-open source indices. Clip positions use integer microseconds.
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{fs, ops::Range, path::Path, time::UNIX_EPOCH};
use vengine_core::{
    Error,
    words::{Word, normalize},
};

mod cuts;
mod outline;
pub use cuts::Edit;
pub use outline::OUTLINE_PAGE_BYTES;
type Result<T> = std::result::Result<T, Error>;

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Clip {
    pub start_us: u64,
    pub end_us: u64,
}

fn us(t: f32) -> u64 {
    (f64::from(t) * 1_000_000.).round() as u64
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Transcript {
    transcript_id: String,
    model_key: String,
    requested_language: String,
    source_size: u64,
    source_mtime_ms: u64,
    source_name: String,
    duration_us: u64,
    words: Vec<Word>,
}

fn invalid(message: &str) -> Error {
    Error::Timeline(message.into())
}

fn stamp(media: &Path) -> Result<(u64, u64)> {
    let meta = media.metadata()?;
    let time = meta
        .modified()?
        .duration_since(UNIX_EPOCH)
        .map_err(|_| invalid("invalid source time"))?;
    Ok((meta.len(), time.as_millis() as u64))
}

fn duration(media: &Path) -> Result<u64> {
    let wav = hound::WavReader::open(media)?;
    let rate = wav.spec().sample_rate;
    if rate == 0 || wav.duration() == 0 {
        return Err(invalid("empty recording"));
    }
    Ok(u64::from(wav.duration()) * 1_000_000 / u64::from(rate))
}

impl Transcript {
    fn id(&self) -> Result<String> {
        #[derive(Serialize)]
        #[serde(rename_all = "camelCase")]
        struct Input<'a> {
            model_key: &'a str,
            requested_language: &'a str,
            words: &'a [Word],
        }
        let input = Input {
            model_key: &self.model_key,
            requested_language: &self.requested_language,
            words: &self.words,
        };
        let digest = Sha256::digest(serde_json::to_vec(&input)?);
        Ok(format!("{digest:x}")[..12].to_owned())
    }

    fn validate(&self) -> Result<()> {
        if self.model_key.trim().is_empty()
            || self.requested_language.trim().is_empty()
            || self.words.is_empty()
        {
            return Err(invalid("model, language and timed words are required"));
        }
        let mut last = 0;
        for w in &self.words {
            if w.text.trim().is_empty()
                || w.text.len() > 768
                || !w.start.is_finite()
                || !w.end.is_finite()
                || w.start < 0.
                || us(w.start) < last
                || us(w.start) >= us(w.end)
                || us(w.end) > self.duration_us
            {
                return Err(invalid("invalid word or overlapping timestamps"));
            }
            last = us(w.end);
        }
        Ok(())
    }

    fn check(&self, media: &Path, expected: &str) -> Result<()> {
        if self.transcript_id != expected
            || self.id()? != expected
            || media.file_name().and_then(|s| s.to_str()) != Some(self.source_name.as_str())
            || stamp(media)? != (self.source_size, self.source_mtime_ms)
            || duration(media)? != self.duration_us
        {
            return Err(invalid(
                "stale recording or transcript. Refresh the word index",
            ));
        }
        self.validate()
    }

    fn clips(&self, clips: Option<Vec<Clip>>) -> Result<Vec<Clip>> {
        let clips = clips.unwrap_or_else(|| {
            vec![Clip {
                start_us: 0,
                end_us: self.duration_us,
            }]
        });
        if clips.len() > 100_000
            || clips
                .iter()
                .any(|c| c.end_us > self.duration_us || c.start_us >= c.end_us)
        {
            return Err(invalid("invalid source clips"));
        }
        Ok(clips)
    }
}

/// Suggest earlier takes only. A repeated single word is often deliberate emphasis.
pub fn find_retakes(words: &[Word]) -> Vec<Range<usize>> {
    let tokens: Vec<_> = words.iter().map(|w| normalize(&w.text)).collect();
    let mut result = Vec::new();
    let mut i = 0;
    while i < tokens.len() {
        let max = 12.min((tokens.len() - i) / 2);
        let repeat = (2..=max).rev().find(|&n| {
            let phrase = &tokens[i..i + n];
            phrase == &tokens[i + n..i + 2 * n]
                && phrase.iter().all(|s| !s.is_empty())
                && phrase.iter().any(|s| s != &phrase[0])
        });
        if let Some(n) = repeat {
            result.push(i..i + n);
            i += n
        } else {
            i += 1
        }
    }
    result
}

#[derive(Deserialize)]
#[serde(
    tag = "action",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
enum Request {
    Index {
        model_key: String,
        requested_language: String,
        words: Vec<Word>,
    },
    Outline {
        expected_id: String,
        clips: Option<Vec<Clip>>,
        #[serde(default)]
        from_sec: f64,
    },
    Retakes {
        expected_id: String,
    },
    Cut {
        expected_id: String,
        clips: Option<Vec<Clip>>,
        #[serde(default)]
        clip: usize,
        ranges: Vec<[usize; 2]>,
    },
    Undo {
        expected_id: String,
        clips: Vec<Clip>,
        edit: Edit,
    },
}

fn load(file: &Path, media: &Path, id: &str) -> Result<Transcript> {
    if !file.symlink_metadata()?.is_file() {
        return Err(invalid("invalid transcript file"));
    }
    let record: Transcript = serde_json::from_slice(&fs::read(file)?)?;
    record.check(media, id)?;
    Ok(record)
}

/// Only index writes a sidecar. All edits are proposals and leave the recording intact.
pub fn execute(media: &Path, media_id: &str, request: Value) -> Result<Value> {
    if media_id.is_empty()
        || media_id.len() > 96
        || !media_id
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'-' | b'_'))
    {
        return Err(invalid("invalid media id"));
    }
    let dir = media
        .parent()
        .ok_or_else(|| invalid("missing recording folder"))?
        .join("transcripts");
    let request: Request = serde_json::from_value(request)?;
    if matches!(request, Request::Index { .. }) {
        fs::create_dir_all(&dir)?;
    }
    if !dir.symlink_metadata()?.is_dir() {
        return Err(invalid("invalid transcripts folder"));
    }
    let file = dir.join(format!("{media_id}.json"));
    match request {
        Request::Index {
            model_key,
            requested_language,
            words,
        } => {
            let (source_size, source_mtime_ms) = stamp(media)?;
            let source_name = media
                .file_name()
                .and_then(|s| s.to_str())
                .ok_or_else(|| invalid("invalid recording name"))?
                .to_owned();
            let mut record = Transcript {
                model_key,
                requested_language,
                words,
                source_size,
                source_mtime_ms,
                source_name,
                duration_us: duration(media)?,
                transcript_id: String::new(),
            };
            record.validate()?;
            record.transcript_id = record.id()?;
            let mut tmp = tempfile::NamedTempFile::new_in(dir)?;
            serde_json::to_writer(&mut tmp, &record)?;
            record.check(media, &record.transcript_id)?;
            tmp.persist(file).map_err(|e| Error::Io(e.error))?;
            Ok(json!({"transcriptId":record.transcript_id,"wordCount":record.words.len()}))
        }
        Request::Outline {
            expected_id,
            clips,
            from_sec,
        } => {
            let record = load(&file, media, &expected_id)?;
            outline::sentences(&record, &record.clips(clips)?, from_sec)
        }
        Request::Retakes { expected_id } => {
            let record = load(&file, media, &expected_id)?;
            let ranges: Vec<_> = find_retakes(&record.words)
                .iter()
                .map(|r| [r.start, r.end])
                .collect();
            Ok(json!({"transcriptId":expected_id,"ranges":ranges}))
        }
        Request::Cut {
            expected_id,
            clips,
            clip,
            ranges,
        } => {
            let record = load(&file, media, &expected_id)?;
            let edit =
                cuts::plan_word_cut_in_pauses(&record, media, record.clips(clips)?, clip, ranges)?;
            // Decoding can take long enough for a new transcription to replace this one.
            load(&file, media, &expected_id)?;
            Ok(serde_json::to_value(edit)?)
        }
        Request::Undo {
            expected_id,
            clips,
            edit,
        } => {
            let record = load(&file, media, &expected_id)?;
            if edit.transcript_id != expected_id {
                return Err(invalid("stale edit"));
            }
            Ok(json!({"clips":record.clips(Some(edit.undo(&clips)?))?}))
        }
    }
}
