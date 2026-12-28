// Interior [scene time, source time from the in point] anchors in seconds.
// Keep the two cut boundaries fixed and never synthesize intermediate faces.
pub(super) fn validate(
    points: &[[f64; 2]],
    duration: f64,
    clip_audio: bool,
) -> Result<(), &'static str> {
    if points.is_empty() {
        return Ok(());
    }
    if clip_audio {
        return Err("sync_points require separate narration; disable clip_audio.use");
    }
    if points.len() > 64 {
        return Err("use at most 64 sync_points per shot");
    }
    let (mut prev_t, mut prev_src) = (0.0, 0.0);
    for &[t, src] in points.iter().chain(std::iter::once(&[duration, duration])) {
        if t <= prev_t || src <= prev_src || (t - src).abs() > 0.125 {
            return Err(
                "sync_points must increase inside the trim and stay within 125 ms of the voice",
            );
        }
        let speed = (src - prev_src) / (t - prev_t);
        if !(0.666666666..=1.500000001).contains(&speed) {
            return Err("sync_points require playback speed between 2/3 and 1.5");
        }
        prev_t = t;
        prev_src = src;
    }
    Ok(())
}

pub(super) fn source_time(points: &[[f64; 2]], duration: f64, t: f64) -> f64 {
    if points.is_empty() || t <= 0.0 || t >= duration {
        return t;
    }
    let i = points.partition_point(|p| p[0] <= t);
    let [a, x] = if i == 0 { [0.0, 0.0] } else { points[i - 1] };
    let [b, y] = points.get(i).copied().unwrap_or([duration, duration]);
    x + (t - a) * (y - x) / (b - a)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn adjusts_only_local_picture_time() {
        let points = [[0.4, 0.3], [0.8, 0.8]];
        assert!(validate(&points, 1.0, false).is_ok());
        for (t, expected) in [
            (0., 0.),
            (0.2, 0.15),
            (0.4, 0.3),
            (0.6, 0.55),
            (0.8, 0.8),
            (1., 1.),
        ] {
            assert!((source_time(&points, 1.0, t) - expected).abs() < 1e-8);
            assert!((source_time(&[], 1.0, t) - t).abs() < 1e-8);
        }
    }
}
