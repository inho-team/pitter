use std::io::{self, Read};
use std::path::Path;
use std::process::{Child, Command, Stdio};
use std::thread;
use std::time::{Duration, Instant};

use crate::{Error, Result};

// One decoded track can occupy up to 512 MiB (about 46 minutes at 48 kHz).
const MAX_SAMPLES: usize = 512 * 1024 * 1024 / size_of::<f32>();
const TIMEOUT: Duration = Duration::from_secs(300);

fn samples(mut input: impl Read, limit: usize) -> Result<Vec<f32>> {
    let mut output = Vec::new();
    let mut buf = [0; 16384];
    let mut pending = 0;
    loop {
        let n = match input.read(&mut buf[pending..]) {
            Err(e) if e.kind() == io::ErrorKind::Interrupted => continue,
            read => read?,
        };
        if n == 0 {
            return if pending == 0 {
                Ok(output)
            } else {
                Err(Error::Ffmpeg("incomplete PCM sample".into()))
            };
        }
        let end = pending + n;
        let count = end / 4;
        if count > limit - output.len() {
            return Err(Error::Ffmpeg(format!(
                "decoded audio exceeds {limit} samples"
            )));
        }
        if output.capacity() - output.len() < count {
            let target = output
                .capacity()
                .saturating_mul(2)
                .max(output.len() + count)
                .min(limit);
            output
                .try_reserve_exact(target - output.len())
                .map_err(|e| Error::Audio(format!("cannot allocate decoded audio: {e}")))?;
        }
        output.extend(
            buf[..end]
                .chunks_exact(4)
                .map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]])),
        );
        pending = end % 4;
        buf.copy_within(end - pending..end, 0);
    }
}

fn diagnostic(mut input: impl Read) -> io::Result<Vec<u8>> {
    let mut message = Vec::new();
    input.by_ref().take(4096).read_to_end(&mut message)?;
    io::copy(&mut input, &mut io::sink())?;
    Ok(message)
}

pub(super) fn run(cmd: &mut Command, path: &Path) -> Result<Vec<f32>> {
    decode(cmd, MAX_SAMPLES, TIMEOUT).map_err(|e| Error::Ffmpeg(format!("{}: {e}", path.display())))
}

fn decode(cmd: &mut Command, limit: usize, timeout: Duration) -> Result<Vec<f32>> {
    let mut child = cmd
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()?;
    let result = collect(&mut child, limit, timeout);
    if result.is_err() {
        let _ = child.kill();
        child.wait()?;
    }
    result
}

fn collect(child: &mut Child, limit: usize, timeout: Duration) -> Result<Vec<f32>> {
    let start = Instant::now();
    let stdout = child
        .stdout
        .take()
        .ok_or_else(|| io::Error::other("missing stdout"))?;
    let stderr = child
        .stderr
        .take()
        .ok_or_else(|| io::Error::other("missing stderr"))?;
    // Drain both pipes concurrently. Neither EOF nor process exit alone implies the other.
    let pcm = thread::Builder::new().spawn(move || samples(stdout, limit))?;
    let errors = thread::Builder::new().spawn(move || diagnostic(stderr))?;
    while !pcm.is_finished() {
        pause(start, timeout)?;
    }
    let output = pcm
        .join()
        .map_err(|_| io::Error::other("PCM reader failed"))??;
    while !errors.is_finished() || child.try_wait()?.is_none() {
        pause(start, timeout)?;
    }
    let message = errors
        .join()
        .map_err(|_| io::Error::other("diagnostic reader failed"))??;
    let status = child.wait()?;
    if !status.success() {
        return Err(Error::Ffmpeg(format!(
            "{status}: {}",
            String::from_utf8_lossy(&message)
        )));
    }
    Ok(output)
}

fn pause(start: Instant, timeout: Duration) -> Result<()> {
    let remaining = timeout.saturating_sub(start.elapsed());
    if remaining.is_zero() {
        return Err(Error::Ffmpeg(format!(
            "decoding timed out after {timeout:?}"
        )));
    }
    thread::sleep(remaining.min(Duration::from_millis(5)));
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fragmented_samples_obey_limit_without_truncation() {
        let bytes = [0.25_f32.to_le_bytes(), (-0.5_f32).to_le_bytes()].concat();
        for split in 0..=bytes.len() {
            let fragmented = bytes[..split].chain(&bytes[split..]);
            assert_eq!(samples(fragmented, 2).unwrap(), [0.25, -0.5]);
        }
        assert!(
            samples(&bytes[..], 1)
                .unwrap_err()
                .to_string()
                .contains("exceeds")
        );
        assert!(
            samples(&bytes[..7], 2)
                .unwrap_err()
                .to_string()
                .contains("incomplete")
        );
    }

    #[test]
    fn diagnostics_are_capped_and_drained() {
        let mut bytes = io::repeat(1).take(100_000);
        assert_eq!(diagnostic(&mut bytes).unwrap().len(), 4096);
        assert_eq!(bytes.limit(), 0);
    }

    #[cfg(unix)]
    #[test]
    fn reaps_stalled_or_oversized_decoder() {
        for (script, expected) in [
            ("exec sleep 30", "timed out"),
            ("exec 1>&- 2>&-; exec sleep 30", "timed out"),
            ("printf 12345678; exec sleep 30", "exceeds"),
        ] {
            let dir = tempfile::tempdir().unwrap();
            let pid = dir.path().join("pid");
            let mut cmd = Command::new("sh");
            cmd.arg("-c")
                .arg(format!("echo $$ > pid; {script}"))
                .current_dir(dir.path());
            let err = decode(&mut cmd, 1, Duration::from_millis(500)).unwrap_err();
            assert!(err.to_string().contains(expected), "{err}");
            let id = std::fs::read_to_string(pid).unwrap();
            assert!(
                !Command::new("kill")
                    .args(["-0", id.trim()])
                    .stderr(Stdio::null())
                    .status()
                    .unwrap()
                    .success()
            );
        }
    }

    #[cfg(unix)]
    #[test]
    fn rejects_failed_decoder_even_with_valid_pcm() {
        let mut cmd = Command::new("sh");
        cmd.args(["-c", "printf 1234; echo invalid >&2; exit 2"]);
        let err = decode(&mut cmd, 1, Duration::from_secs(5)).unwrap_err();
        assert!(err.to_string().contains("invalid"));
    }

    #[test]
    fn decodes_short_synthetic_wav_range() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("input.wav");
        let mut wav = hound::WavWriter::create(
            &path,
            hound::WavSpec {
                channels: 1,
                sample_rate: 48000,
                bits_per_sample: 16,
                sample_format: hound::SampleFormat::Int,
            },
        )
        .unwrap();
        for i in 0..960 {
            wav.write_sample(if i < 480 { 0_i16 } else { 16384_i16 })
                .unwrap();
        }
        wav.finalize().unwrap();
        let output = crate::decode_audio_range(&path, Some((0.01, 0.02))).unwrap();
        assert_eq!(output, vec![0.5; 480]);
    }
}
