//! Manual episode grid and offline beat detection for WAV files.
use crate::{Error, Result};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::path::Path;

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq)]
pub struct Grid {
    pub bpm: f32,
    #[serde(default)]
    pub offset: f32,
}

impl Grid {
    pub(crate) fn validate(self, total: f32) -> Result<()> {
        if !(60.0..=180.0).contains(&self.bpm) || !(0.0..=total).contains(&self.offset) {
            return Err(Error::Timeline(
                "beat_grid requires 60–180 bpm and an offset within the episode".into(),
            ));
        }
        Ok(())
    }
    pub(crate) fn time(self, n: u32) -> f32 {
        self.offset + n.saturating_sub(1) as f32 * 60. / self.bpm
    }
    pub(crate) fn nearest(self, t: f32, total: f32) -> f32 {
        let period = 60. / self.bpm;
        let last = ((total - self.offset) / period).floor();
        self.offset + ((t - self.offset) / period).round().clamp(0., last) * period
    }
}

#[derive(Debug, Serialize)]
pub struct Offset {
    pub path: String,
    pub ms: i64,
    pub off_beat: bool,
}

#[derive(Debug, Serialize, Deserialize, PartialEq)]
pub struct Analysis {
    pub bpm: f32,
    pub offset_ms: u32,
    pub beats: Vec<f32>,
    pub downbeats: Vec<f32>,
    pub source_sha256: String,
}

impl Analysis {
    fn new(grid: Grid, duration: f32, source_sha256: String) -> Self {
        let beats: Vec<_> = (1..)
            .map(|n| grid.time(n))
            .take_while(|&t| t < duration)
            .collect();
        let downbeats = beats.iter().step_by(4).copied().collect();
        Self {
            bpm: grid.bpm,
            offset_ms: (grid.offset * 1000.).round() as u32,
            beats,
            downbeats,
            source_sha256,
        }
    }
}

/// Read only a matching previous result. Invalid or stale outputs are ignored.
/// A requested playback span must agree with the WAV to within one 10 ms hop.
pub fn analyze(path: &Path, cache: &Path, span: Option<f32>) -> Result<Option<Analysis>> {
    let mut file = std::fs::File::open(path)?;
    let mut hash = Sha256::new();
    std::io::copy(&mut file, &mut hash)?;
    let digest = format!("{:x}", hash.finalize());
    let reader = hound::WavReader::open(path)?;
    let duration = reader.duration() as f32 / reader.spec().sample_rate as f32;
    if !duration.is_finite()
        || !(2.0..=14400.).contains(&duration)
        || span.is_some_and(|s| !s.is_finite() || (s - duration).abs() > 0.01)
    {
        return Ok(None);
    }
    if let Ok(bytes) = std::fs::read(cache)
        && let Ok(saved) = serde_json::from_slice::<Analysis>(&bytes)
        && saved.source_sha256 == digest
    {
        let grid = Grid {
            bpm: saved.bpm,
            offset: saved.offset_ms as f32 / 1000.,
        };
        if grid.validate(duration).is_ok()
            && grid.offset < 60. / grid.bpm
            && saved == Analysis::new(grid, duration, digest.clone())
        {
            return Ok(Some(saved));
        }
    }
    let spec = reader.spec();
    let rate = u64::from(spec.sample_rate) * u64::from(spec.channels);
    let onset = match spec.sample_format {
        hound::SampleFormat::Float => envelope(reader.into_samples::<f32>(), rate, 1.)?,
        hound::SampleFormat::Int => envelope(
            reader.into_samples::<i32>(),
            rate,
            2f64.powi(i32::from(spec.bits_per_sample) - 1),
        )?,
    };
    Ok(detect(&onset).map(|grid| Analysis::new(grid, duration, digest)))
}

// Stream 5 ms energy rises. Squaring before mixing preserves stereo transients.
fn envelope<T: hound::Sample + Into<f64>>(
    samples: impl Iterator<Item = hound::Result<T>>,
    rate: u64,
    scale: f64,
) -> Result<Vec<f64>> {
    let mut onset = Vec::new();
    let (mut prev, mut sum, mut count) = (0., 0., 0u64);
    for (i, s) in samples.enumerate() {
        sum += (s?.into() / scale).powi(2);
        count += 1;
        if (i as u64 + 1) * 200 >= (onset.len() as u64 + 1) * rate {
            let energy = sum / count as f64;
            onset.push((energy - prev).max(0.));
            prev = energy;
            sum = 0.;
            count = 0;
        }
    }
    Ok(onset)
}

fn detect(onset: &[f64]) -> Option<Grid> {
    let power = onset.iter().map(|e| e * e).sum::<f64>();
    if !power.is_finite() || power < 1e-12 {
        return None;
    }
    // Fractional periods split correlation across neighboring lags.
    let correlation = |lag: usize| {
        onset
            .iter()
            .zip(onset.iter().skip(lag))
            .map(|(a, b)| a * b)
            .sum::<f64>()
            / power
    };
    let mut left = correlation(66);
    let mut best = 0.35;
    let mut period = None;
    for lag in 67..=200 {
        let right = correlation(lag);
        let score = left + right;
        if score > best {
            best = score;
            period = Some((lag as f64 - left / score).clamp(12000. / 180., 200.));
        }
        left = right;
    }
    let period = period?;
    let bins = period.round() as usize;
    let mut phases = vec![0.; bins];
    for (i, &v) in onset.iter().enumerate() {
        phases[(i as f64 % period).round() as usize % bins] += v;
    }
    let phase = (0..bins).max_by(|&a, &b| phases[a].total_cmp(&phases[b]))?;
    let mut hits = 0;
    let mut strength = 0.;
    for beat in 0..onset.len() {
        let i = (phase as f64 + beat as f64 * period).round() as usize;
        if i >= onset.len() {
            break;
        }
        let peak = onset[i.saturating_sub(1)..(i + 2).min(onset.len())]
            .iter()
            .copied()
            .fold(0., f64::max);
        if peak > 0. {
            hits += 1;
        }
        strength += peak;
    }
    if hits < 4 || strength < onset.iter().sum::<f64>() * 0.2 {
        return None;
    }
    Some(Grid {
        bpm: (12000. / period) as f32,
        offset: phase as f32 / 200.,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn fractional_period_and_unreliable_input() {
        let mut clicks = vec![0.; 2010];
        for n in 0..22 {
            clicks[(n as f64 * 90.5).round() as usize] = 1.;
        }
        assert!(detect(&clicks).is_some_and(|g| (g.bpm - 12000. / 90.5).abs() < 0.1));
        let mut irregular = vec![0.; 2000];
        for i in [1, 105, 260, 500, 901, 1030, 1199, 1390, 1720] {
            irregular[i] = 1.;
        }
        assert!(detect(&irregular).is_none());
    }
}
