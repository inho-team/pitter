use super::{Episode, Error, Failure, Path, cache, load_theme, proof, validate_episode};
use sha2::Digest;

/// The service supplies an empty object for a review, or a pinned review for export.
/// Both passes include local source files, but exclude output names and page numbers.
pub(super) fn inputs(
    episode: &Path,
    audio: Option<&Path>,
    themes: Option<&Path>,
) -> std::result::Result<Option<String>, Failure> {
    let Ok(request) = std::env::var("VENGINE_REVIEW") else {
        return Ok(None);
    };
    let pin: serde_json::Value = serde_json::from_str(&request).map_err(Error::from)?;
    let bytes = vengine_core::read_episode_bytes(episode).map_err(Error::from)?;
    let ep: Episode = serde_json::from_slice(&bytes).map_err(Error::from)?;
    validate_episode(&ep)?;
    let paths = ep.paths(episode);
    let dir = audio.unwrap_or(&paths.audio_dir);
    let theme = load_theme(&ep.channel, themes)?;
    let mut hash = cache::renderer(&theme).map_err(Error::from)?;
    hash.update(sha2::Sha256::digest(&bytes));
    hash.update(proof::inputs(&ep, dir).map_err(Error::from)?);
    let value = serde_json::to_value(&ep).map_err(Error::from)?;
    cache::assets(true, &value, &paths.base_dir, &mut hash).map_err(Error::from)?;
    let digest = format!("{:x}", hash.finalize());
    if let Some(file) = pin["file"].as_str() {
        if pin["inputs"] != digest
            || pin["movie"] != proof::digest(Path::new(file)).map_err(Error::from)?
        {
            return Err(Failure::Other(
                "Review movie or production inputs changed. Render and review again.".into(),
            ));
        }
        if dir
            .canonicalize()
            .map_err(Error::from)?
            .ends_with("draft/audio")
        {
            return Err(Failure::Other(
                "Replace draft audio before exporting.".into(),
            ));
        }
    }
    Ok(Some(digest))
}
