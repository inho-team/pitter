use std::path::Path;
use std::process::Command;

mod decode;

use serde::{Deserialize, Serialize};

use vengine_error::Error;
type Result<T> = std::result::Result<T, Error>;
pub mod wav;

const SAMPLES_PER_SECOND: usize = crate::wav::SAMPLE_RATE_HZ as usize;
/// RMS window for ducking (50ms)
const RMS_WINDOW_SAMPLES: usize = SAMPLES_PER_SECOND / 20;
/// Narration RMS threshold that triggers ducking (dBFS)
const DUCK_THRESHOLD_DB: f32 = -40.0;
const ATTACK_S: f32 = 0.15;
const RELEASE_S: f32 = 0.4;
const FADE_S: f32 = 1.0;
/// Peak ceiling (-1 dBFS)
const CEILING: f32 = 0.891_250_9;

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct MixStats {
    /// Largest absolute value after limiting
    pub peak: f32,
    pub bgm_count: usize,
    #[serde(default)]
    pub ambience_count: usize,
    #[serde(default)]
    pub credits: Vec<String>,
    pub sfx_count: usize,
    /// Number of original clip audio tracks from footage scenes
    #[serde(default)]
    pub clip_count: usize,
}

impl MixStats {
    /// Refresh even an empty list so a rerender never leaves stale attributions.
    pub fn write_credits(&self, movie: &Path) -> std::io::Result<()> {
        std::fs::write(
            movie.with_extension("audio-credits.txt"),
            self.credits.join("\n"),
        )
    }
}

/// Original clip audio: 48kHz mono f32 samples, start time (seconds), gain (dB).
#[derive(Debug, Clone, Default)]
pub struct ClipAudio {
    pub samples: Vec<f32>,
    pub at: f32,
    pub gain_db: f32,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[serde(default)]
pub struct LoopSettings {
    pub attack_s: f32,
    pub release_s: f32,
    pub fade_in_s: f32,
    pub fade_out_s: f32,
    pub crossfade_s: f32,
}

impl Default for LoopSettings {
    fn default() -> Self {
        Self {
            attack_s: ATTACK_S,
            release_s: RELEASE_S,
            fade_in_s: FADE_S,
            fade_out_s: FADE_S,
            crossfade_s: 0.0,
        }
    }
}

struct BgmTrack {
    settings: LoopSettings,
    samples: Vec<f32>,
    from: f32,
    to: f32,
    gain_db: f32,
    duck_db: f32,
}

struct Placed {
    samples: Vec<f32>,
    at: f32,
    gain_db: f32,
}

pub struct Mixer {
    len: usize,
    narration: Vec<f32>,
    bgm: Vec<BgmTrack>,
    sfx: Vec<Placed>,
    clips: Vec<Placed>,
}

/// Converts db in decibels to a linear gain to multiply samples by.
fn linear_gain(db: f32) -> f32 {
    10f32.powf(db / 20.0)
}

/// Converts secs to the nearest sample index; negative values become 0.
fn sample_index(secs: f32) -> usize {
    (secs.max(0.0) * SAMPLES_PER_SECOND as f32).round() as usize
}

impl Mixer {
    /// Creates a mixer with a silent track of total seconds.
    pub fn new(total: f32) -> Self {
        let len = sample_index(total);
        Mixer {
            len,
            narration: vec![0.0; len],
            bgm: vec![],
            sfx: vec![],
            clips: vec![],
        }
    }

    /// Adds the mono samples from the first frame up to the length of the narration track.
    pub fn add_narration(&mut self, samples: &[f32]) {
        for (o, s) in self.narration.iter_mut().zip(samples) {
            *o += *s;
        }
    }

    /// Repeats samples to fill `from..to`. 1-second fades at both ends; `duck_db` is how much to lower it while there is narration (dB).
    pub fn add_bgm(&mut self, samples: &[f32], from: f32, to: f32, gain_db: f32, duck_db: f32) {
        self.add_loop(samples, from..to, gain_db, duck_db, LoopSettings::default());
    }

    /// A repeating bed. Use zero ducking for room tone.
    pub fn add_loop(
        &mut self,
        samples: &[f32],
        span: std::ops::Range<f32>,
        gain_db: f32,
        duck_db: f32,
        settings: LoopSettings,
    ) {
        let from = span.start;
        let to = span.end;
        self.bgm.push(BgmTrack {
            settings,
            samples: samples.to_vec(),
            from,
            to,
            gain_db,
            duck_db,
        });
    }

    /// Places the sound effect samples at at seconds and applies the effects-only attenuation to gain_db.
    pub fn add_sfx(&mut self, samples: &[f32], at: f32, gain_db: f32) {
        const SFX_TRIM_DB: f32 = -6.0;
        self.sfx.push(Placed {
            samples: samples.to_vec(),
            at,
            gain_db: gain_db + SFX_TRIM_DB,
        });
    }

    /// Places the original audio samples at at seconds and adjusts the volume by gain_db.
    pub fn add_clip_audio(&mut self, samples: &[f32], at: f32, gain_db: f32) {
        self.clips.push(Placed {
            samples: samples.to_vec(),
            at,
            gain_db,
        });
    }

    /// Returns per-sample gains that lower the background music by duck_db during narration.
    pub fn duck_envelope(&self, duck_db: f32) -> Vec<f32> {
        self.envelope(duck_db, LoopSettings::default())
    }

    pub fn envelope(&self, duck_db: f32, settings: LoopSettings) -> Vec<f32> {
        let depth = -duck_db.abs();
        let loud: Vec<bool> = self
            .narration
            .chunks(RMS_WINDOW_SAMPLES)
            .map(|w| {
                let rms = (w.iter().map(|x| x * x).sum::<f32>() / w.len() as f32).sqrt();
                rms > 0.0 && 20.0 * rms.log10() > DUCK_THRESHOLD_DB
            })
            .collect();
        let attack_step_db = depth / (settings.attack_s * SAMPLES_PER_SECOND as f32).max(1.0);
        let release_step_db = -depth / (settings.release_s * SAMPLES_PER_SECOND as f32).max(1.0);
        let mut current_db = 0.0f32;
        (0..self.len)
            .map(|i| {
                if loud[i / RMS_WINDOW_SAMPLES] {
                    current_db = (current_db + attack_step_db).max(depth);
                } else {
                    current_db = (current_db + release_step_db).min(0.0);
                }
                linear_gain(current_db)
            })
            .collect()
    }

    /// Mixes all tracks and scales everything down evenly if the peak exceeds -1 dBFS.
    pub fn mix(&self) -> Vec<f32> {
        let mut out = self.narration.clone();
        for b in &self.bgm {
            self.render_bgm(b, &mut out);
        }
        for p in self.sfx.iter().chain(&self.clips) {
            let g = linear_gain(p.gain_db);
            let at = sample_index(p.at);
            for (i, s) in p.samples.iter().enumerate() {
                if let Some(o) = out.get_mut(at + i) {
                    *o += s * g;
                }
            }
        }
        let peak = out.iter().fold(0.0f32, |a, x| a.max(x.abs()));
        if peak > CEILING {
            let k = CEILING / peak;
            out.iter_mut().for_each(|x| *x *= k);
        }
        out
    }

    /// Applies fades and ducking to the background track and adds it to the output buffer.
    fn render_bgm(&self, track: &BgmTrack, output: &mut [f32]) {
        if track.samples.is_empty() {
            return;
        }
        let start = sample_index(track.from).min(self.len);
        let end = sample_index(track.to).min(self.len);
        if end <= start {
            return;
        }
        let sample_count = end - start;
        let settings = track.settings;
        let fade = |secs: f32| (secs * SAMPLES_PER_SECOND as f32).min(sample_count as f32 / 2.0);
        let fade_in = fade(settings.fade_in_s);
        let fade_out = fade(settings.fade_out_s);
        let envelope = (track.duck_db != 0.0).then(|| self.envelope(track.duck_db, settings));
        let gain = linear_gain(track.gain_db);
        let samples = &track.samples;
        let overlap = sample_index(settings.crossfade_s).min(samples.len() / 2);
        let stride = samples.len() - overlap;
        for offset in 0..sample_count {
            let mut level = gain * envelope.as_ref().map_or(1.0, |curve| curve[start + offset]);
            if fade_in > 0.0 {
                level *= (offset as f32 / fade_in).min(1.0);
            }
            if fade_out > 0.0 {
                level *= ((sample_count - offset) as f32 / fade_out).min(1.0);
            }
            let pos = offset % stride;
            let mut value = samples[pos];
            if offset >= stride && pos < overlap {
                let t = pos as f32 / overlap as f32;
                value = samples[stride + pos] * (1.0 - t) + value * t;
            }
            output[start + offset] += value * level;
        }
    }
}

/// Decodes an audio file (mp3/wav/m4a and so on) to 48kHz mono f32 with ffmpeg.
pub fn decode_audio(path: &Path) -> Result<Vec<f32>> {
    decode_audio_range(path, None)
}

/// With `range`, decodes only the `(in, out)` seconds (`-ss in -to out`) to 48kHz mono f32.
pub fn decode_audio_range(path: &Path, range: Option<(f64, f64)>) -> Result<Vec<f32>> {
    let mut cmd = Command::new("ffmpeg");
    cmd.args(["-nostdin", "-v", "error"]);
    if let Some((from, to)) = range {
        cmd.arg("-ss")
            .arg(format!("{from}"))
            .arg("-to")
            .arg(format!("{to}"));
    }
    cmd.arg("-i").arg(path).args([
        "-f",
        "f32le",
        "-ac",
        "1",
        "-ar",
        &crate::wav::SAMPLE_RATE_HZ.to_string(),
        "-",
    ]);
    decode::run(&mut cmd, path)
}
