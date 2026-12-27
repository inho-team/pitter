//! Local directing tools. Keep source episodes, approved themes and review notes immutable.
mod board;
mod brand;
mod qa;
mod tempo;

use clap::{Args, Subcommand};
use serde_json::{Value, json};
use std::{
    fs,
    path::{Path, PathBuf},
    process::ExitCode,
};
use vengine_core::{Composer, Episode, Timeline, audio::build_mix_with, narration_track};
use vengine_render::{Failure, Prepared, RenderScope, prepare_render, registry};

type Result<T> = std::result::Result<T, Box<dyn std::error::Error>>;

#[derive(Args)]
pub(crate) struct Source {
    episode: PathBuf,
    #[arg(long)]
    audio: Option<PathBuf>,
    #[arg(long)]
    themes: Option<PathBuf>,
    #[arg(long)]
    json: bool,
}

#[derive(Subcommand)]
pub(crate) enum Request {
    /// Compare three pacing presets on the opening sentences.
    Tempo {
        #[command(flatten)]
        source: Source,
        #[arg(long, default_value = "tempo")]
        out: PathBuf,
    },
    /// Measure the draft mix and flag listening risks.
    AudioQa {
        #[command(flatten)]
        source: Source,
        #[arg(long)]
        mix: Option<PathBuf>,
    },
    /// Export review cards, optionally with a second theme folder.
    Storyboard {
        #[command(flatten)]
        source: Source,
        #[arg(long)]
        candidate: Option<PathBuf>,
        #[arg(long, default_value = "review")]
        out: PathBuf,
    },
    /// Estimate a channel palette and edit cues from a local reference.
    BrandScan {
        reference: PathBuf,
        #[arg(long)]
        channel: String,
        #[arg(long, default_value = "brand")]
        out: PathBuf,
        #[arg(long)]
        json: bool,
    },
}

impl Request {
    pub(crate) fn run(&self) -> ExitCode {
        let (result, json) = match self {
            Self::Tempo { source, out } => (tempo::compare(source, out), source.json),
            Self::AudioQa { source, mix } => (qa::report(source, mix.as_deref()), source.json),
            Self::Storyboard {
                source,
                candidate,
                out,
            } => (
                board::export(source, candidate.as_deref(), out),
                source.json,
            ),
            Self::BrandScan {
                reference,
                channel,
                out,
                json,
            } => (brand::scan(reference, channel, out), *json),
        };
        match result {
            Ok(v) => {
                if json {
                    println!("{v}")
                } else if matches!(self, Self::AudioQa { .. }) {
                    qa::print(&v)
                } else {
                    println!("{v:#}")
                }
                ExitCode::SUCCESS
            }
            Err(e) => {
                if json {
                    println!("{}", json!({"ok":false,"error":e.to_string()}))
                }
                eprintln!("error: {e}");
                ExitCode::from(2)
            }
        }
    }
}

fn failure(e: Failure) -> String {
    match e {
        Failure::Validation(v) => v.join("\n"),
        Failure::Other(s) => s,
        other => format!("{other:?}"),
    }
}
impl Source {
    fn prepare(&self, episode: &Path, themes: Option<PathBuf>) -> Result<Prepared> {
        Ok(prepare_render(
            RenderScope::Stills,
            episode,
            self.audio.clone(),
            themes,
            false,
        )
        .map_err(failure)?)
    }
    fn episode(&self) -> Result<Episode> {
        let ep = serde_json::from_slice(&fs::read(&self.episode)?)?;
        vengine_render::validate::validate_episode(&ep).map_err(failure)?;
        Ok(ep)
    }
}

fn composer(p: &Prepared) -> Composer<'_> {
    Composer::new(&p.ep, &p.tl, &p.scenes, p.top.as_deref(), &p.theme)
}

fn mix(p: &Prepared, base: &Path) -> Result<Vec<f32>> {
    let narration = narration_track(&p.ep, &p.tl, &p.audio_dir)?;
    Ok(build_mix_with(
        &p.ep,
        &p.tl,
        &narration,
        base,
        &p.theme,
        &registry::clip_audio(&p.ep, &p.tl, base)?,
    )?
    .0)
}

fn save(file: &Path, v: Value) -> Result<Value> {
    fs::write(file, serde_json::to_vec_pretty(&v)?)?;
    Ok(v)
}
