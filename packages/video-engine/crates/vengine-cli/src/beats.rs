use std::path::{Path, PathBuf};
use vengine_core::{Episode, Error, Timeline};

pub fn run(episode: &Path, wav: Option<PathBuf>, out: &Path) -> Result<(), Error> {
    let ep: Episode = serde_json::from_slice(&vengine_core::read_episode_bytes(episode)?)?;
    let paths = ep.paths(episode);
    let (path, span) = if let Some(file) = wav {
        (file, None)
    } else {
        let bgm = ep
            .audio
            .bgm
            .as_ref()
            .ok_or_else(|| Error::Audio("provide --wav or audio.bgm".into()))?;
        let tl = Timeline::build(&ep, &paths.audio_dir)?;
        (
            paths.base_dir.join(&bgm.file),
            Some(tl.resolve(&bgm.to) - tl.resolve(&bgm.from)),
        )
    };
    if let Ok(target) = out.canonicalize()
        && (target == episode.canonicalize()? || target == path.canonicalize()?)
    {
        return Err(Error::Audio("choose a separate beat output file".into()));
    }
    let result = vengine_core::beats::analyze(&path, out, span)?;
    if result.is_none() {
        eprintln!("No reliable beat grid. Check the rhythm and playback duration.");
    }
    let bytes = serde_json::to_vec_pretty(&result)?;
    if std::fs::read(out).ok().as_deref() != Some(&bytes) {
        let mut tmp = tempfile::NamedTempFile::new_in(
            out.parent()
                .filter(|p| !p.as_os_str().is_empty())
                .unwrap_or(Path::new(".")),
        )?;
        std::io::Write::write_all(&mut tmp, &bytes)?;
        tmp.persist(out).map_err(|e| e.error)?;
    }
    Ok(())
}
