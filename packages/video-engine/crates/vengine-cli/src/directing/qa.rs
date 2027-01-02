use super::*;
use vengine_core::{
    audio::{Mixer, decode_audio},
    encode, load_theme, read_mono48,
};
use vengine_narration::rhythm;

fn rms_db(samples: &[f32]) -> f32 {
    10. * (samples.iter().map(|x| x * x).sum::<f32>() / samples.len().max(1) as f32).log10()
}

// Compare actual simultaneous 50 ms windows, including effects that start before speech.
fn effects(ep: &Episode, tl: &Timeline, base: &Path, voice: &[f32]) -> Result<Vec<Value>> {
    ep.audio
        .sfx
        .iter()
        .map(|s| {
            let at = tl.resolve(&s.at);
            let effect = decode_audio(&base.join(&s.file))?;
            let start = (at * 48000.) as usize;
            let skip = (-at * 48000.) as usize;
            let a = effect.get(skip..).unwrap_or_default();
            let b = voice.get(start..).unwrap_or_default();
            let n = a.len().min(b.len());
            let mut overlap = false;
            let mut delta = f32::NEG_INFINITY;
            for (fx, speech) in a[..n].chunks(2400).zip(b[..n].chunks(2400)) {
                let level = rms_db(speech);
                if level > -40. {
                    overlap = true;
                    delta = delta.max(rms_db(fx) + s.gain_db - level);
                }
            }
            Ok(
                json!({"file":s.file,"at":at,"gain_db":s.gain_db,"speech_overlap":overlap,
 "max_relative_db":delta,"masking":delta>= -6.}),
            )
        })
        .collect()
}

fn duck(ep: &Episode, tl: &Timeline, voice: &[f32]) -> Option<Value> {
    let b = ep.audio.bgm.as_ref()?;
    let mut mixer = Mixer::new(tl.total);
    mixer.add_narration(voice);
    let from = tl.resolve(&b.from);
    let to = tl.resolve(&b.to);
    let count = mixer
        .envelope(b.duck_db, b.settings)
        .iter()
        .take((to * 48000.) as usize)
        .skip((from * 48000.) as usize)
        .filter(|x| **x < 1.)
        .count();
    Some(json!({"from":from,"to":to,"gain_db":b.gain_db,"duck_db":b.duck_db,"ducked_ms":count/48}))
}

pub(super) fn report(src: &Source, input: Option<&Path>) -> Result<Value> {
    let ep = src.episode()?;
    let paths = ep.paths(&src.episode);
    let dir = src.audio.as_ref().unwrap_or(&paths.audio_dir);
    let tl = Timeline::build(&ep, dir)?;
    let voice = narration_track(&ep, &tl, dir)?;
    let rhythm = rhythm::audit(&ep, dir)?;
    let base = &paths.base_dir;
    let temp = tempfile::tempdir()?;
    let draft = temp.path().join("draft.wav");
    let (wav, peak) = if let Some(path) = input {
        (
            path,
            read_mono48(path)?
                .iter()
                .map(|x| x.abs())
                .fold(0., f32::max),
        )
    } else {
        let theme = load_theme(&ep.channel, src.themes.as_deref())?;
        let clips = registry::clip_audio(&ep, &tl, base)?;
        let (samples, stats) = build_mix_with(&ep, &tl, &voice, base, &theme, &clips)?;
        vengine_render::write_wav(&samples, &draft)?;
        (draft.as_path(), stats.peak)
    };
    let (target, ceiling) = encode::targets();
    let measurement = encode::measure_mix(wav)?;
    let sfx = effects(&ep, &tl, base, &voice)?;
    let bgm = duck(&ep, &tl, &voice);
    let mut warnings = rhythm.warnings.clone();
    if let Some((i, tp, _)) = measurement {
        if (i - target).abs() > 1. {
            warnings.push("Integrated loudness differs from target by over 1 LU".into());
        }
        if tp > ceiling {
            warnings.push("True peak exceeds target".into());
        }
    } else {
        warnings.push("No finite loudness measurement; check for silence".into());
    }
    for s in &sfx {
        if s["masking"] == true {
            warnings.push(format!("Possible masking at {} s: {}", s["at"], s["file"]));
        }
    }
    if bgm.as_ref().is_some_and(|b| b["ducked_ms"] == 0) {
        warnings.push("No BGM attenuation in the scheduled interval".into());
    }
    Ok(
        json!({"checked":{"groups":["loudness","rhythm","sfx","bgm"],"warning_count":warnings.len(),"warnings":warnings},
 "unchecked":["pronunciation","intonation","emotion","timbre","effect choice"],
 "mix_sha256":vengine_render::proof::digest(wav)?,
 "loudness":{"integrated_lufs":measurement.map(|m|m.0),"true_peak_dbtp":measurement.map(|m|m.1),"lra_lu":measurement.map(|m|m.2),
 "target_lufs":target,"target_dbtp":ceiling,"sample_peak_mono":peak,"mixer_ceiling_dbfs":-1},
 "rhythm":rhythm,"sfx":sfx,"bgm":bgm}),
    )
}

pub(super) fn print(v: &Value) {
    let l = &v["loudness"];
    println!(
        "Measure\tActual\tTarget\nLUFS\t{}\t{}\ndBTP\t{}\t{}\nLRA (LU)\t{}",
        l["integrated_lufs"], l["target_lufs"], l["true_peak_dbtp"], l["target_dbtp"], l["lra_lu"]
    );
    for k in ["rhythm", "sfx", "bgm", "checked", "unchecked"] {
        println!("{k}\t{}", v[k]);
    }
}
