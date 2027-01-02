mod args;
mod beats;
mod cmd;
mod directing;

use std::process::ExitCode;

use clap::Parser;

use args::{Cli, Cmd, DataCmd};
use cmd::frame::frame_cmd;
use cmd::misc::{data_fetch, data_imagery, schema_cmd};
use cmd::narration::narration_cmd;
use vengine_render::{Failure, check, render};

/// Runs the command-line request and returns the matching exit code.
fn main() -> ExitCode {
    let cmd = Cli::parse().cmd;
    if let Cmd::Direct(ref request) = cmd {
        return request.run();
    }
    let json = matches!(
        cmd,
        Cmd::Timeline { json: true, .. }
            | Cmd::Check { json: true, .. }
            | Cmd::Frame { json: true, .. }
    );
    let result = match cmd {
        Cmd::Direct(_) => unreachable!(),
        Cmd::Audio {
            cmd: args::AudioCmd::Beats { episode, wav, out },
        } => beats::run(&episode, wav, &out).map_err(|e| Failure::Other(e.to_string())),
        Cmd::Shorts {
            episode,
            from,
            to,
            out,
            audio,
        } => cmd::shorts::run(&episode, &from, &to, &out, audio),
        Cmd::Subtitles {
            episode,
            audio,
            language,
            out,
        } => cmd::timeline::subtitles(&episode, audio, &language, &out),
        Cmd::Timeline {
            episode,
            audio,
            json,
        } => cmd::timeline::run(&episode, audio, json),
        Cmd::Render {
            draft,
            encoder,
            episode,
            audio,
            out,
            stills,
            stills_only,
            themes,
            page_numbers,
            progress,
        } => {
            vengine_core::render::report_progress(progress);
            cmd::timeline::with_audio(&episode, audio, draft, |audio| {
                vengine_core::encode::with_encoder(encoder, || {
                    render(
                        &episode,
                        audio,
                        out,
                        stills,
                        stills_only,
                        themes,
                        page_numbers,
                    )
                })
            })
        }
        Cmd::Check {
            episode,
            audio,
            deep,
            themes,
            json,
        } => check::run(&episode, audio, deep, themes, json),
        Cmd::Frame {
            draft,
            episode,
            at,
            out,
            audio,
            themes,
            page_numbers,
            json,
        } => cmd::timeline::with_audio(&episode, audio, draft, |audio| {
            frame_cmd(&episode, &at, &out, audio, themes, page_numbers, json)
        }),
        Cmd::Schema { kind, json } => schema_cmd(kind.as_deref(), json),
        Cmd::Narration { cmd } => narration_cmd(cmd),
        Cmd::Data {
            cmd: DataCmd::Fetch,
        } => data_fetch(),
        Cmd::Data {
            cmd: DataCmd::Imagery { episode, audio },
        } => data_imagery(&episode, audio),
    };
    if json {
        if let Err(f) = &result {
            if let Some(v) = failure_json(f) {
                println!("{v}");
            }
        }
    }
    match result {
        Ok(()) => ExitCode::SUCCESS,
        Err(Failure::Reported(code)) => ExitCode::from(code),
        Err(Failure::Validation(errs)) => {
            for e in errs {
                eprintln!("{e}");
            }
            ExitCode::from(2)
        }
        Err(Failure::LowConfidence(lines)) => {
            eprintln!("sentences that match below 0.8 (the files were written; check them):");
            for l in lines {
                eprintln!("  {l}");
            }
            ExitCode::from(3)
        }
        Err(Failure::Other(m)) => {
            eprintln!("error: {m}");
            ExitCode::from(1)
        }
    }
}

/// Failure object for `--json`. None when the result was already written (`Reported`).
fn failure_json(f: &Failure) -> Option<serde_json::Value> {
    let (verdict, errors): (&str, Vec<serde_json::Value>) = match f {
        Failure::Reported(_) => return None,
        Failure::Validation(v) => (
            "invalid",
            v.iter()
                .map(|m| serde_json::json!({"code": "validation", "message": m}))
                .collect(),
        ),
        Failure::LowConfidence(v) => (
            "low_confidence",
            v.iter()
                .map(|m| serde_json::json!({"code": "low_confidence", "message": m}))
                .collect(),
        ),
        Failure::Other(m) => (
            "error",
            vec![serde_json::json!({"code": "error", "message": m})],
        ),
    };
    Some(serde_json::json!({"ok": false, "verdict": verdict, "errors": errors}))
}
