//! Second-pass corrections proposed from independent per-line transcripts.
use crate::narration::{SplitEntry, write_wav};
use std::path::Path;
use vengine_core::words::{LineWords, Word};
use vengine_core::{Error, words};

const RATE: usize = vengine_core::wav::SAMPLE_RATE_HZ as usize;

// Preserve signs, decimal points and units in the confirmation pass.
fn clean(text: &str) -> String {
    let mut chars = text.chars().peekable();
    let mut out = String::new();
    while let Some(c) = chars.next() {
        if c.is_alphanumeric()
            || matches!(c, '+' | '-' | '−' | '%')
            || (c == '.'
                && out.ends_with(|ch: char| ch.is_ascii_digit())
                && chars.peek().is_some_and(char::is_ascii_digit))
        {
            out.push(c);
        }
    }
    out
}

fn heard(words: &[Word]) -> String {
    clean(&words.iter().map(|w| w.text.as_str()).collect::<String>())
}

// Only a whole-word prefix followed by the full next script is evidence of a spill.
fn spill(left: &str, actual: &str, right: &str, words: &[Word]) -> Option<f32> {
    if right.chars().count() < 3 || actual == left {
        return None;
    }
    let text = heard(words);
    let extra = text.strip_suffix(right)?;
    if extra.chars().count() < 4 || actual.ends_with(extra) {
        return None;
    }
    let kept = left.strip_suffix(extra)?;
    if kept.is_empty() || !actual.ends_with(kept) {
        return None;
    }
    let mut prefix = String::new();
    for pair in words.windows(2) {
        prefix.push_str(&pair[0].text);
        if clean(&prefix) == extra {
            return Some(pair[1].start);
        }
    }
    None
}

// Search ±900 ms in 10 ms blocks; require at least 120 ms below −40 dBFS RMS.
fn pause(samples: &[f32], target: f32, start: f32, end: f32) -> Option<f32> {
    let lo = (target - 0.9).max(start + 0.12);
    let hi = (target + 0.9).min(end - 0.12);
    let part = samples.get((lo * RATE as f32) as usize..(hi * RATE as f32) as usize)?;
    let mut run = 0;
    let mut best = None;
    let mut distance = f32::INFINITY;
    for (i, quiet) in part
        .chunks_exact(RATE / 100)
        .map(|chunk| chunk.iter().map(|x| x * x).sum::<f32>() < 0.0001 * chunk.len() as f32)
        .chain([false])
        .enumerate()
    {
        if quiet {
            run += 1;
            continue;
        }
        if run >= 12 {
            let center = lo + (i as f32 - run as f32 / 2.0) * 0.01;
            if (target - center).abs() < distance {
                best = Some(center);
                distance = (target - center).abs();
            }
        }
        run = 0;
    }
    best
}

pub(crate) fn repair(
    samples: &[f32],
    entries: &mut [SplitEntry],
    scripts: &[String],
    dir: &Path,
    mut measure: impl FnMut(&Path, &str) -> Result<LineWords, Error>,
) -> Result<(), Error> {
    let expected: Vec<_> = scripts.iter().map(|s| clean(s)).collect();
    let mut actual = entries
        .iter()
        .map(|e| {
            words::load(dir, &e.id).map(|x| {
                x.unwrap_or(LineWords {
                    id: e.id.clone(),
                    words: vec![],
                })
            })
        })
        .collect::<Result<Vec<_>, _>>()?;
    for i in 1..entries.len() {
        let left = heard(&actual[i - 1].words);
        let Some(offset) = spill(&expected[i - 1], &left, &expected[i], &actual[i].words) else {
            continue;
        };
        let old = entries[i].start;
        let Some(cut) = pause(samples, old + offset, old, entries[i].end) else {
            continue;
        };
        // An extra leading syllable may be the clipped tail of the preceding sentence.
        let previous = if i >= 2
            && !expected[i - 1].starts_with(&left)
            && heard(&actual[i - 2].words) == expected[i - 2]
        {
            pause(samples, entries[i - 1].start, entries[i - 2].start, old)
        } else {
            None
        };
        let first = i - 1 - usize::from(previous.is_some());
        let mut proposed = entries[first..=i].to_vec();
        if let Some(t) = previous {
            proposed[0].end = t;
            proposed[1].start = t;
        }
        proposed[i - 1 - first].end = cut;
        proposed[i - first].start = cut;
        let temp = tempfile::tempdir()?;
        let mut checked = Vec::new();
        for (entry, script) in proposed.iter().zip(&expected[first..=i]) {
            let path = temp.path().join(format!("{}.wav", checked.len()));
            let range = (entry.start * RATE as f32) as usize..(entry.end * RATE as f32) as usize;
            let audio = samples
                .get(range)
                .ok_or_else(|| Error::Audio("invalid correction range".into()))?;
            write_wav(audio, &path)?;
            let result = measure(&path, &entry.id)?;
            if heard(&result.words) != *script {
                break;
            }
            checked.push(result);
        }
        if checked.len() != proposed.len() {
            continue;
        }
        for (index, line) in checked.iter().enumerate() {
            std::fs::copy(
                temp.path().join(format!("{index}.wav")),
                dir.join(format!("{}.wav", line.id)),
            )?;
            words::save(dir, line)?;
        }
        entries[first..=i].clone_from_slice(&proposed);
        actual[first..=i].clone_from_slice(&checked);
        eprintln!(
            "verified sentence boundary before {}: {old:.3}s -> {cut:.3}s",
            entries[i].id
        );
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn word(text: &str, start: f32) -> Word {
        Word {
            text: text.into(),
            start,
            end: start + 0.1,
        }
    }

    #[test]
    fn moves_only_a_missing_phrase_into_the_preceding_line() {
        let words = [
            word("이제 좀 마음이 놓이네,", 0.14),
            word("그렇게 오래 기다렸는데", 1.8),
        ];
        assert_eq!(
            spill(
                "다행이다이제좀마음이놓이네",
                "네다행이다",
                "그렇게오래기다렸는데",
                &words
            ),
            Some(1.8)
        );
        assert_eq!(
            spill(
                "다행이다이제좀마음이놓이네",
                "다행이다이제좀마음이놓이네",
                "그렇게오래기다렸는데",
                &words
            ),
            None
        );
        assert_eq!(
            spill("다행이다이제좀마음이놓이네", "다행이다", "다른대사", &words),
            None
        );
    }

    #[test]
    fn requires_a_sustained_pause_near_the_estimate() {
        let mut samples = vec![0.2; 48000 * 3];
        samples[48000..49000].fill(0.0);
        assert_eq!(pause(&samples, 1.0, 0.0, 3.0), None);
        samples[60000..84000].fill(0.0);
        assert!((pause(&samples, 1.0, 0.0, 3.0).unwrap() - 1.5).abs() < 0.02);
        assert_eq!(pause(&samples, 1.0, 0.0, 1.1), None);
    }

    #[test]
    fn replaces_both_recordings_only_after_both_transcripts_match() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let mut samples = vec![0.2; RATE * 4];
        samples[2 * RATE..2 * RATE + RATE / 2].fill(0.);
        let scripts = vec![
            "다행이다 이제 마음이 놓이네".to_string(),
            "그렇게 오래".to_string(),
        ];
        let mut entries = vec![];
        for (id, start, end, text) in [
            ("a", 0., 1., "다행이다"),
            ("b", 1., 4., "이제 마음이 놓이네"),
        ] {
            entries.push(SplitEntry {
                id: id.into(),
                start,
                end,
                score: 1.,
                patched: false,
            });
            let mut words = vec![word(text, 0.)];
            if id == "b" {
                words.push(word("그렇게 오래", 1.25));
            }
            words::save(
                root,
                &LineWords {
                    id: id.into(),
                    words,
                },
            )
            .unwrap();
            std::fs::write(root.join(format!("{id}.wav")), b"original").unwrap();
        }
        let before = entries.clone();
        for valid in [false, true] {
            let mut calls = 0;
            repair(&samples, &mut entries, &scripts, root, |path, id| {
                assert!(path.is_file());
                let text = if !valid && calls == 1 {
                    "다른 말"
                } else {
                    &scripts[calls]
                };
                calls += 1;
                Ok(LineWords {
                    id: id.into(),
                    words: vec![word(text, 0.)],
                })
            })
            .unwrap();
            assert_eq!(calls, 2);
            if !valid {
                assert_eq!(entries, before);
                for id in ["a", "b"] {
                    assert_eq!(
                        std::fs::read(root.join(format!("{id}.wav"))).unwrap(),
                        b"original"
                    );
                }
                assert_eq!(
                    words::load(root, "a").unwrap().unwrap().words[0].text,
                    "다행이다"
                );
            }
        }
        assert!((entries[0].end - 2.25).abs() < 0.02);
        assert_eq!(entries[0].end, entries[1].start);
        let mut total = 0;
        for (i, entry) in entries.iter().enumerate() {
            let path = root.join(format!("{}.wav", entry.id));
            total += hound::WavReader::open(path).unwrap().duration();
            assert_eq!(
                words::load(root, &entry.id).unwrap().unwrap().words[0].text,
                scripts[i]
            );
        }
        assert_eq!(total as usize, samples.len());
    }
}
