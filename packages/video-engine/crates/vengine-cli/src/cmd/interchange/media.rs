use super::layout::Rate;
use serde_json::Value;
use std::{path::Path, process::Command};

#[derive(Clone)]
pub(super) struct Media {
    pub url: String,
    pub width: u64,
    pub height: u64,
    pub frames: u64,
    pub channels: u64,
    pub tc: u64,
    pub drop_frame: bool,
}

fn timecode(rate: Rate, s: &str) -> Result<u64, String> {
    let bad = "Invalid source timecode";
    let parts = s
        .split([':', ';'])
        .map(str::parse::<u64>)
        .collect::<Result<Vec<_>, _>>()
        .map_err(|_| bad)?;
    let &[h, m, sec, frame] = parts.as_slice() else {
        return Err(bad.into());
    };
    let fps = rate.nominal();
    if h >= 24 || m >= 60 || sec >= 60 || frame >= fps {
        return Err(bad.into());
    }
    let minutes = 60 * h + m;
    let mut frames = (60 * minutes + sec) * fps + frame;
    if s.contains(';') {
        if !matches!(rate.num, 30000 | 60000) {
            return Err(bad.into());
        }
        let drop = fps / 15;
        if !m.is_multiple_of(10) && sec == 0 && frame < drop {
            return Err(bad.into());
        }
        frames -= drop * (minutes - minutes / 10);
    }
    Ok(frames)
}

fn file_url(path: &Path) -> Result<String, String> {
    let path = path.to_str().ok_or("Invalid media path")?;
    #[cfg(windows)]
    let normalized = path.trim_start_matches(r"\\?\").replace('\\', "/");
    #[cfg(windows)]
    let path = normalized.as_str();
    if path.starts_with("UNC/") || path.starts_with("//") {
        return Err("Choose local media".into());
    }
    let mut url = String::from(if path.starts_with('/') {
        "file://"
    } else {
        "file:///"
    });
    for b in path.bytes() {
        if b.is_ascii_alphanumeric() || b"/-._~:".contains(&b) {
            url.push(b as char)
        } else {
            url.push_str(&format!("%{b:02X}"))
        }
    }
    Ok(url)
}

pub(super) fn probe(root: &Path, file: &str, rate: Rate) -> Result<Media, String> {
    let path = root
        .join(file)
        .canonicalize()
        .map_err(|_| "Missing source media")?;
    if !path.starts_with(root) || !path.is_file() {
        return Err("Choose media in the workspace".into());
    }
    let url = file_url(&path)?;
    let output = Command::new("ffprobe")
        .args([
            "-v",
            "error",
            "-protocol_whitelist",
            "file",
            "-show_streams",
            "-show_format",
            "-of",
            "json",
        ])
        .arg(path)
        .output()
        .map_err(|_| "Install ffprobe to export media")?;
    let bad = "Cannot read source media";
    if !output.status.success() {
        return Err(bad.into());
    }
    let data: Value = serde_json::from_slice(&output.stdout).map_err(|_| bad)?;
    let streams = data["streams"].as_array().ok_or(bad)?;
    let video = streams
        .iter()
        .find(|s| s["codec_type"] == "video")
        .ok_or(bad)?;
    let fps = video["avg_frame_rate"].as_str().ok_or(bad)?;
    if fps != format!("{}/{}", rate.num, rate.den) {
        return Err("Match source and project frame rates or export MP4".into());
    }
    let channels = streams
        .iter()
        .filter(|s| s["codec_type"] == "audio")
        .map(|s| s["channels"].as_u64().ok_or(bad))
        .collect::<Result<Vec<_>, _>>()?;
    if channels.len() > 1 || channels.first().is_some_and(|c| *c > 2) {
        return Err("Mix multiple audio tracks or export MP4".into());
    }
    let code = video["tags"]["timecode"]
        .as_str()
        .or_else(|| data["format"]["tags"]["timecode"].as_str())
        .or_else(|| streams.iter().find_map(|s| s["tags"]["timecode"].as_str()))
        .unwrap_or("00:00:00:00");
    let frames = if let Some(n) = video["nb_frames"].as_str() {
        n.parse().map_err(|_| bad)?
    } else {
        let duration = video["duration"]
            .as_str()
            .ok_or(bad)?
            .parse::<f64>()
            .map_err(|_| bad)?;
        rate.frames((duration * 1e6).round() as u64)?
    };
    if frames > rate.frames(86_400_000_000)? {
        return Err("Source exceeds one day".into());
    }
    Ok(Media {
        url,
        width: video["width"].as_u64().ok_or(bad)?,
        height: video["height"].as_u64().ok_or(bad)?,
        frames,
        channels: channels.first().copied().unwrap_or(0),
        tc: timecode(rate, code)?,
        drop_frame: code.contains(';'),
    })
}
