use std::{collections::HashSet, fs, path::Path};
use vengine_cli::{align, narration};
use vengine_core::{Episode, Error, read_mono48, words};
use vengine_narration::voice;

fn fail(message: &str) -> Error {
    Error::Audio(message.to_owned())
}

fn copy_audio(ep: &Episode, src: &Path, to: &Path) -> Result<(), Error> {
    let mut ids = HashSet::new();
    for line in &ep.lines {
        let id = &line.id;
        if id.is_empty()
            || id.len() > 80
            || !id
                .bytes()
                .all(|c| c.is_ascii_alphanumeric() || b"_-".contains(&c))
            || !ids.insert(id.to_ascii_lowercase())
        {
            return Err(fail("Unsafe or duplicate recording ID"));
        }
        if words::is_stale(src, id) {
            return Err(fail("Word times are stale. Split the recording again."));
        }
        for suffix in ["wav", "words.json"] {
            let name = format!("{id}.{suffix}");
            let path = src.join(&name);
            if !path.symlink_metadata()?.is_file() {
                return Err(fail("Expected regular recording files"));
            }
            fs::copy(path, to.join(name))?;
        }
    }
    let split = src.join("split.json");
    if !split.symlink_metadata()?.is_file() {
        return Err(fail("Missing split recording metadata"));
    }
    let entries: Vec<narration::SplitEntry> = serde_json::from_slice(&fs::read(&split)?)?;
    if !entries
        .iter()
        .map(|e| &e.id)
        .eq(ep.lines.iter().map(|l| &l.id))
    {
        return Err(fail("Split recording does not match the script order"));
    }
    fs::copy(split, to.join("split.json"))?;
    Ok(())
}

fn score_words(dir: &Path, id: &str, script: &str) -> Result<f32, Error> {
    let transcript = words::load(dir, id)?.ok_or_else(|| fail("Missing word times"))?;
    let words: Vec<_> = transcript
        .words
        .into_iter()
        .map(|w| align::Word {
            text: w.text,
            start: w.start,
            end: w.end,
        })
        .collect();
    if words.is_empty() {
        return Err(fail("No speech detected in the replacement"));
    }
    Ok(align::assign_lines(&[script.to_owned()], &words)[0].score)
}

pub(super) fn record(
    episode: &Path,
    id: &str,
    take: &Path,
    speaker: Option<&str>,
    audio: Option<&Path>,
    out: &Path,
) -> Result<f32, Error> {
    if out.try_exists()? {
        return Err(fail("Choose a new output folder"));
    }
    let original = vengine_core::read_episode_bytes(episode)?;
    let mut ep: Episode = serde_json::from_slice(&original)?;
    let text = narration::speaker_lines(&ep, speaker)?
        .into_iter()
        .find(|l| l.id == id)
        .ok_or_else(|| fail("Sentence does not belong to this speaker"))?
        .narration
        .clone();
    let stage = tempfile::tempdir_in(vengine_core::episode_dir(out))?;
    let dir = stage.path().join("audio");
    fs::create_dir(&dir)?;
    copy_audio(&ep, audio.unwrap_or(&ep.paths(episode).audio_dir), &dir)?;
    ep.audio_dir = None;
    let project = stage.path().join("episode.json");
    fs::write(&project, serde_json::to_vec(&ep)?)?;
    narration::patch(&project, id, take)?;
    narration::write_words(&project, Some(&[id.to_owned()]), None)?;
    let score = score_words(&dir, id, &text)?;
    let split = dir.join("split.json");
    let mut entries: Vec<narration::SplitEntry> = serde_json::from_slice(&fs::read(&split)?)?;
    let entry = entries
        .iter_mut()
        .find(|e| e.id == id)
        .ok_or_else(|| fail("Unknown split entry"))?;
    entry.score = score;
    entry.start = 0.;
    entry.end = read_mono48(&dir.join(format!("{id}.wav")))?.len() as f32 / 48000.;
    // Include this replacement in the same-speaker comparison. Previously patched lines
    // stay excluded from the reference set. Preserve the patch flag in the output.
    let mut comparison = entries.clone();
    for e in &mut comparison {
        if e.id == id {
            e.patched = false
        }
    }
    fs::write(&split, serde_json::to_vec(&comparison)?)?;
    let report = voice::lines(&dir, &project).map_err(Error::Audio)?;
    eprintln!("voice per sentence: {report}");
    let checked = report["lines"]
        .as_array()
        .is_some_and(|rows| rows.iter().any(|r| r["id"] == id && r["verdict"] == "PASS"));
    if !checked {
        eprintln!("PATCH_REVIEW {id}: speaker consistency requires a listening check.")
    }
    fs::write(&split, serde_json::to_vec_pretty(&entries)?)?;
    fs::rename(
        dir.join(format!("{id}.orig.wav")),
        dir.join(format!("previous.{id}.wav")),
    )?;
    if vengine_core::read_episode_bytes(episode)? != original || out.try_exists()? {
        return Err(fail("Episode or output changed during recording"));
    }
    fs::rename(dir, out)?;
    Ok(score)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn episode(id: &str) -> Episode {
        serde_json::from_value(serde_json::json!({
          "channel":"example","format":{"aspect":"16:9","fps":30},
          "lines":[{"id":id,"narration":"우리 데리러 나오셨나 봐."}],
          "scenes":[{"kind":"card","lines":[id]}]
        }))
        .unwrap()
    }

    #[test]
    fn isolated_copy_refuses_unsafe_ids_and_mismatched_metadata() {
        let original = tempfile::tempdir().unwrap();
        let staged = tempfile::tempdir().unwrap();
        let src = original.path();
        let to = staged.path();
        let mut invalid = episode("valid");
        invalid.lines[0].id = "../outside".into();
        assert!(copy_audio(&invalid, src, to).is_err());
        fs::write(src.join("n04.wav"), b"source").unwrap();
        fs::write(src.join("n04.words.json"), "{}").unwrap();
        fs::write(src.join("split.json"), "[]").unwrap();
        assert!(copy_audio(&episode("n04"), src, to).is_err());
        fs::write(
            src.join("split.json"),
            r#"[{"id":"n04","start":0,"end":2,"score":1}]"#,
        )
        .unwrap();
        copy_audio(&episode("n04"), src, to).unwrap();
        fs::write(to.join("n04.wav"), b"changed").unwrap();
        assert_eq!(fs::read(src.join("n04.wav")).unwrap(), b"source");
    }

    #[test]
    fn new_words_are_required_and_rescored() {
        let d = tempfile::tempdir().unwrap();
        let text = "우리 데리러 나오셨나 봐.";
        let path = d.path().join("n04.words.json");
        fs::write(&path, r#"{"id":"n04","words":[]}"#).unwrap();
        assert!(score_words(d.path(), "n04", text).is_err());
        fs::write(
            &path,
            r#"{"id":"n04","words":[{"text":"우리 데리러 나오셨나봐","start":0,"end":2}]}"#,
        )
        .unwrap();
        assert_eq!(score_words(d.path(), "n04", text).unwrap(), 1.);
        assert!(score_words(d.path(), "n04", "아무도 없어").unwrap() < 0.8);
    }
}
