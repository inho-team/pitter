#![cfg(test)]

use std::path::Path;

use vengine_core::audio::{Mixer, build_mix};
use vengine_core::{Episode, Theme, Timeline, narration_track};

const SR: usize = 48000;

fn tone(secs: f32, amp: f32) -> Vec<f32> {
    (0..(secs * SR as f32) as usize)
        .map(|i| amp * (i as f32 * 440.0 * std::f32::consts::TAU / SR as f32).sin())
        .collect()
}

fn db(x: f32) -> f32 {
    20.0 * x.log10()
}

/// Narration at 1.0–2.0 seconds
fn narrated(total: f32) -> Mixer {
    let mut m = Mixer::new(total);
    let mut n = vec![0.0; SR];
    n.extend(tone(1.0, 0.5));
    m.add_narration(&n);
    m
}

#[test]
fn duck_envelope() {
    let m = narrated(5.0);
    let env = m.duck_envelope(-12.0);
    let at = |t: f32| db(env[(t * SR as f32) as usize]);
    assert!((at(1.5) + 12.0).abs() < 0.5, "1.5s: {}", at(1.5));
    assert!(at(3.0).abs() < 0.5, "3.0s: {}", at(3.0));
    assert!(at(0.5).abs() < 0.5, "0.5s: {}", at(0.5));
}

#[test]
fn duck_applies_to_bgm_in_mix() {
    let mut m = narrated(5.0);
    m.add_bgm(&vec![0.1; 5 * SR], 0.0, 5.0, 0.0, -12.0);
    let out = m.mix();
    assert!((out[3 * SR] - 0.1).abs() < 0.005);
}

#[test]
fn sfx_at_time() {
    let mut m = Mixer::new(4.0);
    m.add_sfx(&tone(0.5, 0.5), 2.0, 0.0);
    let out = m.mix();
    assert!(out[..2 * SR].iter().all(|x| *x == 0.0));
    let peak = out[2 * SR..].iter().fold(0.0f32, |a, x| a.max(x.abs()));
    assert!((db(peak / 0.5) + 6.0).abs() < 0.01);
}

#[test]
fn clip_audio_at_time() {
    let mut m = Mixer::new(4.0);
    m.add_clip_audio(&tone(0.5, 0.5), 1.0, -6.0);
    let out = m.mix();
    assert!(out[..SR].iter().all(|x| *x == 0.0));
    let peak = out.iter().fold(0.0f32, |a, x| a.max(x.abs()));
    assert!((peak - 0.25).abs() < 0.02, "peak {peak}");
}

#[test]
fn no_clipping() {
    let mut m = narrated(4.0);
    m.add_bgm(&tone(4.0, 0.9), 0.0, 4.0, 0.0, 0.0);
    m.add_sfx(&tone(1.0, 0.9), 1.0, 0.0);
    m.add_sfx(&tone(1.0, 0.9), 1.0, 0.0);
    let out = m.mix();
    assert!(out.iter().all(|x| x.abs() <= 1.0));
    assert!(out.iter().any(|x| x.abs() > 0.5));
}

#[test]
fn bgm_loops_and_fades() {
    let mut m = Mixer::new(5.0);
    m.add_bgm(&vec![0.2; SR / 2], 0.5, 4.5, 0.0, 0.0);
    let out = m.mix();
    assert!(
        out[..SR / 2].iter().all(|x| *x == 0.0),
        "silent before from"
    );
    assert!(out[SR / 2].abs() < 0.001, "the opening fade starts from 0");
    assert!(
        (out[SR] - 0.1).abs() < 0.005,
        "half gain at the 0.5-second mark"
    );
    assert!(
        (out[2 * SR + SR / 2] - 0.2).abs() < 0.005,
        "a short file repeats and keeps playing"
    );
    assert!(
        (out[4 * SR] - 0.1).abs() < 0.005,
        "half gain 0.5 seconds before the end"
    );
    assert!(
        out[4 * SR + SR / 2..].iter().all(|x| *x == 0.0),
        "silent after to"
    );
}

#[test]
fn gain_db_scales_bgm() {
    let mut m = Mixer::new(4.0);
    m.add_bgm(&vec![0.4; 4 * SR], 0.0, 4.0, -6.0, 0.0);
    let out = m.mix();
    assert!((out[2 * SR] - 0.4 * 0.5012).abs() < 0.005);
}

fn write_wav(path: &Path, samples: &[f32]) {
    write_at_rate(path, samples, 48000)
}

fn write_at_rate(path: &Path, samples: &[f32], rate: u32) {
    let spec = hound::WavSpec {
        channels: 1,
        sample_rate: rate,
        bits_per_sample: 16,
        sample_format: hound::SampleFormat::Int,
    };
    let mut w = hound::WavWriter::create(path, spec).unwrap();
    for s in samples {
        w.write_sample((s * 32767.0) as i16).unwrap();
    }
    w.finalize().unwrap();
}

fn setup(audio_json: &str) -> (tempfile::TempDir, Episode, Timeline, Vec<f32>) {
    let dir = tempfile::tempdir().unwrap();
    let ep: Episode = serde_json::from_str(&format!(
        r#"{{"channel":"t","format":{{"aspect":"16:9","fps":30}},
        "timing":{{"lead_in":0.6,"gap":0.45,"outro":2.2}},
        "lines":[{{"id":"n01","narration":"a"}}],
        "scenes":[{{"kind":"card","lines":["n01"],"signature":true,"heading":"x"}}],
        "audio":{audio_json}}}"#
    ))
    .unwrap();
    std::fs::create_dir(dir.path().join("audio")).unwrap();
    write_wav(&dir.path().join("audio/n01.wav"), &tone(1.0, 0.3));
    let tl = Timeline::build(&ep, &dir.path().join("audio")).unwrap();
    let narr = narration_track(&ep, &tl, &dir.path().join("audio")).unwrap();
    (dir, ep, tl, narr)
}

#[test]
fn signature_sound_at_scene_start() {
    let (dir, ep, tl, narr) = setup("{}");
    let sig = dir.path().join("sig.wav");
    write_wav(&sig, &tone(0.3, 0.4));
    let mut theme = Theme::default();
    theme.signature.sound = Some(sig);
    assert!(
        (tl.lines[0].start - 2.2).abs() < 1e-3,
        "{}",
        tl.lines[0].start
    );
    assert!(
        narr[..(2.2 * SR as f32) as usize - 1]
            .iter()
            .all(|x| *x == 0.0)
    );
    let (mix, stats) = build_mix(&ep, &tl, &narr, dir.path(), &theme).unwrap();
    assert!(mix[..SR / 4].iter().any(|x| x.abs() > 0.1));
    assert!(
        mix[SR / 2..2 * SR].iter().all(|x| *x == 0.0),
        "quiet after the signature sound and before the narration"
    );
    assert_eq!(stats.sfx_count, 1);
    assert!(stats.peak <= 1.0);
}

#[test]
fn signature_sound_unset_is_skipped() {
    let (dir, ep, tl, narr) = setup("{}");
    let (mix, stats) = build_mix(&ep, &tl, &narr, dir.path(), &Theme::default()).unwrap();
    assert!(mix[..SR / 4].iter().all(|x| *x == 0.0));
    assert_eq!(stats.sfx_count, 0);
}

#[test]
fn signature_sound_missing_file_is_error() {
    let (dir, ep, tl, narr) = setup("{}");
    let mut theme = Theme::default();
    theme.signature.sound = Some(dir.path().join("없는 소리.wav"));
    let err = build_mix(&ep, &tl, &narr, dir.path(), &theme)
        .unwrap_err()
        .to_string();
    assert!(err.contains("signature"), "{err}");
}

#[test]
fn missing_sfx_file_names_field() {
    let (dir, ep, tl, narr) =
        setup(r#"{"sfx":[{"file":"nope.wav","at":"n01.start","rights":"CC0"}]}"#);
    let err = build_mix(&ep, &tl, &narr, dir.path(), &Theme::default())
        .unwrap_err()
        .to_string();
    assert!(err.contains("audio.sfx[0].file"), "{err}");
}

#[test]
fn relative_files_resolve_against_episode_dir_with_stats() {
    let (dir, ep, tl, narr) = setup(
        r#"{"bgm":{"file":"음악 폴더/bgm.wav","from":"n01.start","to":"n01.end","gain_db":-10,"duck_db":-12,"rights":"CC0"},
            "sfx":[{"file":"hit.wav","at":"n01.start+0.2","rights":"CC0"}]}"#,
    );
    std::fs::create_dir(dir.path().join("음악 폴더")).unwrap();
    write_wav(&dir.path().join("음악 폴더/bgm.wav"), &tone(0.5, 0.5));
    write_wav(&dir.path().join("hit.wav"), &tone(0.2, 0.5));
    let (mix, stats) = build_mix(&ep, &tl, &narr, dir.path(), &Theme::default()).unwrap();
    assert_eq!(mix.len(), narr.len());
    assert_eq!((stats.bgm_count, stats.sfx_count), (1, 1));
    assert!(stats.peak > 0.0 && stats.peak <= 1.0);
}

#[test]
fn loop_blends_tail_into_head_and_releases_after_voice() {
    use vengine_audio::LoopSettings;
    let settings = LoopSettings {
        fade_in_s: 0.,
        fade_out_s: 0.,
        crossfade_s: 2. / SR as f32,
        attack_s: 0.,
        release_s: 0.01,
    };
    let mut mixer = Mixer::new(0.2);
    mixer.add_loop(&[0., 0., 0.1, 0.1, 0.2, 0.2], 0.0..0.2, 0., 0., settings);
    let mix = mixer.mix();
    assert_eq!(&mix[..9], &[0., 0., 0.1, 0.1, 0.2, 0.1, 0.1, 0.1, 0.2]);
    mixer.add_narration(&vec![0.3; SR / 20]);
    let env = mixer.envelope(-12., settings);
    assert!((db(env[0]) + 12.).abs() < 0.01);
    assert!((db(env[SR / 20 + 239]) + 6.).abs() < 0.01);
    assert_eq!(env[SR / 20 + 500], 1.);
}

#[test]
fn four_roles_resample_and_encode() {
    let (dir, ep, tl, narr) = setup(
        r#"{
 "bgm":{"file":"bed.wav","from":"n01.start","to":"n01.end","duck_db":-12,"attack_s":0.01,"release_s":0.02,"fade_in_s":0,"fade_out_s":0,"rights":"CC0","author":"A","source":"https://example.org/a"},
 "ambience":[{"file":"room.wav","from":"n01.start","to":"n01.end","crossfade_s":0.01,"fade_in_s":0,"fade_out_s":0,"rights":"CC BY 4.0","author":"B"}],
 "sfx":[{"file":"hit.wav","at":"n01.start+0.2","rights":"CC0"},{"file":"hit.wav","at":"n01.start+0.6","rights":"CC0"}]}"#,
    );
    let path = |file: &str| dir.path().join(file);
    write_at_rate(&path("bed.wav"), &vec![0.2; 11025], 44100);
    write_at_rate(&path("room.wav"), &vec![0.05; 2400], 24000);
    write_wav(&path("hit.wav"), &vec![0.2; 480]);
    let (mix, stats) = build_mix(&ep, &tl, &narr, dir.path(), &Theme::default()).unwrap();
    assert_eq!(mix.len(), narr.len());
    assert_eq!(stats.ambience_count, 1);
    let at = (tl.lines[0].start * SR as f32).round() as usize;
    let residual = |i: usize| mix[at + i] - narr[at + i];
    assert!((residual(100) - 0.2).abs() < 0.02);
    assert!((residual(9500) - 0.1).abs() < 0.002);
    assert!((residual(9610) - 0.2).abs() < 0.002);
    assert!((residual(30100) - 0.1).abs() < 0.002);
    assert_eq!(stats.credits.len(), 3);
    assert!(
        stats
            .credits
            .iter()
            .any(|line| line.contains("CC BY 4.0") && line.contains("B"))
    );
    assert!(
        stats
            .credits
            .iter()
            .any(|line| line.contains("https://example.org/a"))
    );
    let wav = path("mix.wav");
    write_wav(&wav, &mix);
    assert!(vengine_encode::measure_mix(&wav).unwrap().is_some());
    let movie = path("out.mp4");
    stats.write_credits(&movie).unwrap();
    let text = std::fs::read_to_string(path("out.audio-credits.txt")).unwrap();
    assert_eq!(text.lines().count(), 3);
    assert_eq!(text.matches("hit.wav").count(), 1);
    assert!(!text.contains(dir.path().to_str().unwrap()));
    let mut encoder = vengine_encode::Encoder::start(&movie, (64, 64), 10, &wav).unwrap();
    for _ in 0..(tl.total * 10.).ceil() as usize {
        encoder.push(&[0; 64 * 64 * 4]).unwrap();
    }
    encoder.finish().unwrap();
    let decoded = vengine_audio::decode_audio(&movie).unwrap();
    assert!(decoded.len().abs_diff(mix.len()) < SR / 5);
    assert!(decoded.iter().any(|v| v.abs() > 0.01));
}

#[test]
fn studio_narration_gain_is_per_id_and_preserves_sources() {
    let (dir, _, _, original) = setup("{}");
    let (edited, _, _, quieter) = setup(r#"{"narration_gain_db":{"n01":-6.0}}"#);
    assert_eq!(original.len(), quieter.len());
    let ratio = 10.0_f32.powf(-6.0 / 20.0);
    assert!(
        original
            .iter()
            .zip(&quieter)
            .all(|(a, b)| (a * ratio - b).abs() < 1e-6)
    );
    assert_eq!(
        std::fs::read(dir.path().join("audio/n01.wav")).unwrap(),
        std::fs::read(edited.path().join("audio/n01.wav")).unwrap()
    );
}
