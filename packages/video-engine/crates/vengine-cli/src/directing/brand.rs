use super::*;
use image::{Rgb, RgbImage};
use std::{collections::BTreeMap, process::Command};

const FRAME: usize = 96 * 54 * 3;
type Color = [u8; 3];

// Bound both passes to a minute. Only statistics and a new palette graphic leave memory.
fn decode(path: &Path, args: &[&str]) -> Result<Vec<u8>> {
    let result = Command::new("ffmpeg")
        .args([
            "-nostdin",
            "-v",
            "error",
            "-protocol_whitelist",
            "file",
            "-f",
            "mov",
            "-i",
        ])
        .arg(path)
        .args(["-t", "60"])
        .args(args)
        .arg("pipe:1")
        .output()
        .map_err(|e| format!("cannot run ffmpeg: {e}"))?;
    if !result.status.success() {
        return Err(format!("ffmpeg: {}", String::from_utf8_lossy(&result.stderr)).into());
    }
    Ok(result.stdout)
}

fn onsets(path: &Path) -> Result<Vec<Value>> {
    let data = decode(
        path,
        &[
            "-map", "0:a:0?", "-vn", "-ac", "1", "-ar", "8000", "-f", "s16le",
        ],
    )?;
    let mut prev = 0.;
    let mut events = vec![];
    for (i, window) in data.chunks(800).enumerate() {
        let peak = window
            .chunks_exact(2)
            .map(|b| i16::from_le_bytes([b[0], b[1]]).unsigned_abs())
            .max()
            .unwrap_or(0) as f32
            / 32768.;
        if peak > 0.1 && peak > prev * 3. {
            events.push(json!({"at":i as f32*0.05,"peak_dbfs":20.*peak.log10()}));
        }
        prev = peak;
    }
    Ok(events)
}

fn brightness(c: Color) -> usize {
    (c[0] as usize * 3 + c[1] as usize * 6 + c[2] as usize) / 10
}
fn hex(c: Color) -> String {
    format!("#{:02X}{:02X}{:02X}", c[0], c[1], c[2])
}

fn palette(data: &[u8]) -> [Color; 5] {
    let mut bins = BTreeMap::new();
    for p in data.chunks_exact(3) {
        let color = [p[0], p[1], p[2]].map(|x| x / 16 * 16 + 8);
        *bins.entry(color).or_insert(0usize) += 1;
    }
    let mut colors: Vec<_> = bins.into_iter().collect();
    colors.sort_by_key(|(_, n)| std::cmp::Reverse(*n));
    let bg = colors[0].0;
    let ink = if brightness(bg) > 140 {
        [10; 3]
    } else {
        [250; 3]
    };
    let mut vivid = colors
        .iter()
        .take(32)
        .map(|(c, _)| *c)
        .filter(|c| *c != bg)
        .collect::<Vec<_>>();
    vivid.sort_by_key(|c| {
        c.iter().min().copied().unwrap_or(0) as i16 - c.iter().max().copied().unwrap_or(0) as i16
    });
    let muted = std::array::from_fn(|i| bg[i] / 2 + ink[i] / 2);
    [
        bg,
        ink,
        vivid.first().copied().unwrap_or(ink),
        vivid.get(1).copied().unwrap_or(muted),
        muted,
    ]
}

fn cues(data: &[u8]) -> Value {
    let mut cuts = vec![];
    let mut lower = vec![];
    let mut previous: Option<&[u8]> = None;
    for (i, frame) in data.chunks_exact(FRAME).enumerate() {
        let at = i as f32 / 4.;
        let luma = frame[FRAME * 3 / 4..]
            .chunks_exact(3)
            .map(|p| brightness([p[0], p[1], p[2]]))
            .sum::<usize>() as f32
            / (FRAME / 12) as f32;
        lower.push(json!({"at":at,"mean_luma":luma}));
        if let Some(prev) = previous {
            let diff = frame
                .iter()
                .zip(prev)
                .map(|(a, b)| a.abs_diff(*b) as usize)
                .sum::<usize>() as f32
                / FRAME as f32;
            if diff > 35. {
                let transition = if luma < 20. {
                    "dip_black"
                } else if luma > 235. {
                    "dip_white"
                } else {
                    "hard cut"
                };
                cuts.push(json!({"at":at,"mean_rgb_delta":diff,"transition_hint":transition}));
            }
        }
        previous = Some(frame);
    }
    let duration = (data.len() / FRAME) as f32 / 4.;
    json!({"sample_seconds":duration,"mean_shot_seconds":duration/(cuts.len()+1) as f32,"cuts":cuts,"lower_quarter":lower})
}

pub(super) fn scan(reference: &Path, channel: &str, out: &Path) -> Result<Value> {
    if channel.is_empty()
        || !channel
            .chars()
            .all(|c| c.is_alphanumeric() || matches!(c, '-' | '_'))
    {
        return Err("use a channel name with letters, numbers, _ or -".into());
    }
    if !reference.is_file() {
        return Err("expected a local MP4 or MOV file".into());
    }
    let path = reference.canonicalize()?;
    let data = decode(
        &path,
        &[
            "-an",
            "-vf",
            "fps=4,scale=96:54",
            "-pix_fmt",
            "rgb24",
            "-f",
            "rawvideo",
        ],
    )?;
    if data.len() < FRAME {
        return Err("ffmpeg produced no video samples".into());
    }
    let colors = palette(&data);
    let [bg, ink, accent, highlight, muted] = colors.map(hex);
    let themes = out.join("themes");
    fs::create_dir_all(&themes)?;
    let file = themes.join(format!("{channel}.toml"));
    let draft = format!(
        "# Candidate only. Confirm before use.\nname = \"{channel}\"\n[color]\nbg = \"{bg}\"\nink = \"{ink}\"\naccent = \"{accent}\"\nhighlight = \"{highlight}\"\nmuted = \"{muted}\"\n[caption]\nquestion = \"{accent}\"\n"
    );
    use std::io::Write;
    fs::File::create_new(file)?.write_all(draft.as_bytes())?;
    vengine_core::load_theme(channel, Some(&themes))?;
    RgbImage::from_fn(600, 150, |x, _| Rgb(colors[x as usize / 120]))
        .save(out.join("preview.png"))?;
    let audio = onsets(&path);
    save(
        &out.join("brand-sheet.json"),
        json!({"channel":channel,"colors":{"bg":bg,"ink":ink,"accent":accent,"highlight":highlight,"muted":muted},
 "preview":"preview.png","confidence":{"palette":"dominant bins plus derived contrast and midpoint","timing":"low; 4 fps, mean RGB change > 35","sfx":"low; 50 ms peak jumps may be speech"},
 "timing":cues(&data),"possible_audio_onsets":audio.as_ref().ok(),"audio_note":audio.err().map(|e|e.to_string()),
 "review_only":["caption size, position and font weight","transition timing","sound placement and voice","supply owned fonts, logo and audio"]}),
    )
}
