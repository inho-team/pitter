//! Evaluate frame-aligned signals. True frames protect the entire overlapping
//! pause. Use function syntax, e.g. `and(audio(0.2), not(blackdetect()))`.
//! Arguments are positional JSON values. Omit trailing defaults. Call
//! `reference()` for the signatures. Stream indices start at zero.
//! OR and XOR pad missing frames with false. AND stops at the shorter input.
//! NOT only inverts existing frames.

use crate::pause_map::Gap;
use regex::Regex;
use serde_json::Value;

type Result<T> = std::result::Result<T, &'static str>;
type Mask = Vec<bool>;

/// Each block contains one video frame's interleaved signed PCM samples.
/// Channels are ordered left, right, center. All three names alias mono.
pub struct Audio<'a> {
    pub channels: usize,
    pub blocks: &'a [&'a [i16]],
}

/// Full-range 8-bit luma planes, tightly packed in row order.
pub struct Video<'a> {
    pub width: usize,
    pub height: usize,
    pub frames: &'a [&'a [u8]],
}

#[derive(Default)]
pub struct Signals<'a> {
    pub audio: &'a [Audio<'a>],
    pub video: Option<Video<'a>>,
    /// One caption per frame, including empty strings for gaps.
    pub subtitles: &'a [&'a str],
}

enum Method {
    Audio,
    Motion,
    Black,
    Subtitle,
    Word,
    Or,
    And,
    Xor,
    Not,
}

struct Signature {
    name: &'static str,
    stream: &'static str,
    args: &'static [(&'static str, Option<&'static str>)],
    method: Method,
}

const PAIR: &[(&str, Option<&str>)] = &[("mask", None), ("mask", None)];
const METHODS: &[Signature] = &[
    Signature {
        name: "audio",
        stream: "audio",
        args: &[
            ("threshold", Some("0.04")),
            ("stream", Some("0")),
            ("channel", Some("\"all\"")),
        ],
        method: Method::Audio,
    },
    Signature {
        name: "motion",
        stream: "video",
        args: &[
            ("threshold", Some("0.02")),
            ("width", Some("400")),
            ("blur", Some("1")),
            ("roi", Some("null")),
        ],
        method: Method::Motion,
    },
    Signature {
        name: "blackdetect",
        stream: "video",
        args: &[("threshold", Some("0.98")), ("pixel_black", Some("0.1"))],
        method: Method::Black,
    },
    Signature {
        name: "subtitle",
        stream: "subtitle",
        args: &[("pattern", None)],
        method: Method::Subtitle,
    },
    Signature {
        name: "word",
        stream: "subtitle",
        args: &[("value", None)],
        method: Method::Word,
    },
    Signature {
        name: "or",
        stream: "mask",
        args: PAIR,
        method: Method::Or,
    },
    Signature {
        name: "and",
        stream: "mask",
        args: PAIR,
        method: Method::And,
    },
    Signature {
        name: "xor",
        stream: "mask",
        args: PAIR,
        method: Method::Xor,
    },
    Signature {
        name: "not",
        stream: "mask",
        args: &[("mask", None)],
        method: Method::Not,
    },
];

/// Signatures and signal requirements from the evaluator registry.
pub fn reference() -> String {
    METHODS
        .iter()
        .map(|s| {
            let args = s
                .args
                .iter()
                .map(|(name, default)| {
                    default.map_or_else(|| name.to_string(), |d| format!("{name}={d}"))
                })
                .collect::<Vec<_>>();
            format!("{}({}) [{}]", s.name, args.join(", "), s.stream)
        })
        .collect::<Vec<_>>()
        .join("\n")
}

/// Parse and evaluate a single expression. Invalid input never returns a partial mask.
pub fn evaluate(mut source: &str, signals: &Signals<'_>) -> Result<Mask> {
    let mask = expression(&mut source, signals, 0)?;
    if !source.trim().is_empty() {
        return Err("trailing expression input");
    }
    Ok(mask)
}

fn take(source: &mut &str, token: char) -> Result<()> {
    *source = source
        .trim_start()
        .strip_prefix(token)
        .ok_or("expected delimiter")?;
    Ok(())
}

fn expression(source: &mut &str, signals: &Signals<'_>, depth: usize) -> Result<Mask> {
    if depth >= 48 {
        return Err("expression too deep");
    }
    let (name, rest) = source.split_once('(').ok_or("expected method call")?;
    let spec = METHODS
        .iter()
        .find(|s| s.name == name.trim())
        .ok_or("unknown method")?;
    *source = rest;
    let mut values = Vec::new();
    let mut masks = Vec::new();
    for (i, &(kind, default)) in spec.args.iter().enumerate() {
        if source.trim_start().starts_with(')') {
            values.push(
                serde_json::from_str(default.ok_or("missing argument")?)
                    .map_err(|_| "invalid default")?,
            );
            continue;
        }
        if i > 0 {
            take(source, ',')?;
        }
        if kind == "mask" {
            masks.push(expression(source, signals, depth + 1)?);
        } else {
            // A closing parenthesis is a DSL delimiter, not a JSON stream separator.
            let mut parser = serde_json::Deserializer::from_str(source);
            values.push(
                <Value as serde::Deserialize>::deserialize(&mut parser)
                    .map_err(|_| "expected JSON argument")?,
            );
            *source = &source[parser.into_iter::<Value>().byte_offset()..];
        }
    }
    take(source, ')')?;
    match spec.method {
        Method::Audio => audio(&values, signals.audio),
        Method::Motion | Method::Black => {
            let video = signals.video.as_ref().ok_or("missing video")?;
            let size = video
                .width
                .checked_mul(video.height)
                .ok_or("frame too large")?;
            if size == 0 || video.frames.iter().any(|f| f.len() != size) {
                return Err("invalid frame dimensions");
            }
            if matches!(spec.method, Method::Motion) {
                motion(&values, video)
            } else {
                let ratio = unit(&values[0])?;
                let level = unit(&values[1])? * 255.;
                Ok(video
                    .frames
                    .iter()
                    .map(|frame| {
                        let dark = frame.iter().filter(|&&p| f64::from(p) <= level).count();
                        dark as f64 / size as f64 >= ratio
                    })
                    .collect())
            }
        }
        Method::Subtitle | Method::Word => {
            let text = values[0]
                .as_str()
                .filter(|s| !s.is_empty())
                .ok_or("expected nonempty string")?;
            let pattern = if matches!(spec.method, Method::Word) {
                format!(r"\b{}\b", regex::escape(text))
            } else {
                text.to_owned()
            };
            let re = Regex::new(&pattern).map_err(|_| "invalid subtitle pattern")?;
            Ok(signals
                .subtitles
                .iter()
                .map(|s| !s.is_empty() && re.is_match(s))
                .collect())
        }
        Method::Not => Ok(masks.remove(0).into_iter().map(|v| !v).collect()),
        Method::And => Ok(masks[0]
            .iter()
            .zip(&masks[1])
            .map(|(a, b)| *a && *b)
            .collect()),
        Method::Or | Method::Xor => {
            let mut left = masks.remove(0);
            left.resize(left.len().max(masks[0].len()), false);
            for (a, b) in left.iter_mut().zip(&masks[0]) {
                if matches!(spec.method, Method::Or) {
                    *a |= *b
                } else {
                    *a ^= *b
                }
            }
            Ok(left)
        }
    }
}

fn unit(v: &Value) -> Result<f64> {
    v.as_f64()
        .filter(|x| (0.0..=1.0).contains(x))
        .ok_or("expected fraction in [0,1]")
}
fn index(v: &Value) -> Result<usize> {
    v.as_u64()
        .and_then(|x| usize::try_from(x).ok())
        .ok_or("expected unsigned integer")
}

fn audio(args: &[Value], streams: &[Audio<'_>]) -> Result<Mask> {
    let threshold = unit(&args[0])? * f64::from(i16::MAX);
    let stream = streams
        .get(index(&args[1])?)
        .ok_or("missing audio stream")?;
    let channels = stream.channels;
    let channel = match args[2].as_str() {
        Some("all") => None,
        Some("left") => Some(0),
        Some("right") => Some(usize::from(channels > 1)),
        Some("center") if channels != 2 => Some(if channels == 1 { 0 } else { 2 }),
        _ => return Err("unknown or unavailable channel"),
    };
    if channels == 0 {
        return Err("invalid channel count");
    }
    stream
        .blocks
        .iter()
        .map(|block| {
            if block.len() % channels != 0 {
                return Err("incomplete PCM sample");
            }
            let peak = block
                .iter()
                .enumerate()
                .filter(|(i, _)| channel.is_none_or(|c| i % channels == c))
                .map(|(_, s)| s.saturating_abs())
                .max();
            Ok(peak.is_some_and(|p| f64::from(p) >= threshold))
        })
        .collect()
}

/// ROI is [x,y,width,height] in source pixels. Average square tiles to
/// fit the requested width, then box-blur by radius in reduced pixels.
/// Motion is the mean absolute luma change since the previous frame.
fn motion(args: &[Value], video: &Video<'_>) -> Result<Mask> {
    let threshold = unit(&args[0])? * 255.;
    let width = index(&args[1])?;
    let blur = index(&args[2])?;
    if width == 0 || blur > 32 {
        return Err("invalid analysis width or blur radius");
    }
    let (x, y, w, h) = match &args[3] {
        Value::Null => (0, 0, video.width, video.height),
        Value::Array(v) if v.len() == 4 => {
            (index(&v[0])?, index(&v[1])?, index(&v[2])?, index(&v[3])?)
        }
        _ => return Err("invalid ROI"),
    };
    if w == 0 || h == 0 || w > video.width.saturating_sub(x) || h > video.height.saturating_sub(y) {
        return Err("ROI outside frame");
    }
    let step = w.div_ceil(width);
    let cols = w.div_ceil(step);
    let rows = h.div_ceil(step);
    let mut previous: Option<Vec<f64>> = None;
    Ok(video
        .frames
        .iter()
        .map(|frame| {
            let mut pixels = Vec::new();
            for top in (y..y + h).step_by(step) {
                for left in (x..x + w).step_by(step) {
                    let bottom = top.saturating_add(step).min(y + h);
                    let right = left.saturating_add(step).min(x + w);
                    let total: f64 = (top..bottom)
                        .map(|r| {
                            let row = r * video.width;
                            frame[row + left..row + right]
                                .iter()
                                .map(|&p| f64::from(p))
                                .sum::<f64>()
                        })
                        .sum();
                    pixels.push(total / ((bottom - top) * (right - left)) as f64);
                }
            }
            if blur > 0 {
                pixels = box_filter(&pixels, cols, rows, blur);
                pixels = box_filter(&pixels, rows, cols, blur);
            }
            let changed = previous.as_ref().is_some_and(|prev| {
                let total: f64 = prev.iter().zip(&pixels).map(|(a, b)| (a - b).abs()).sum();
                total / pixels.len() as f64 >= threshold
            });
            previous = Some(pixels);
            changed
        })
        .collect())
}

// Transpose after each pass so both passes operate on contiguous rows.
fn box_filter(input: &[f64], width: usize, height: usize, radius: usize) -> Vec<f64> {
    let mut out = vec![0.; input.len()];
    for (y, row) in input.chunks_exact(width).enumerate() {
        let mut sum: f64 = row.iter().take(radius).sum();
        for x in 0..width {
            if let Some(v) = row.get(x + radius) {
                sum += v;
            }
            if x > radius {
                sum -= row[x - radius - 1];
            }
            let count = (x + radius + 1).min(width) - x.saturating_sub(radius);
            out[x * height + y] = sum / count as f64;
        }
    }
    out
}

/// Convert consecutive hits into half-open protected intervals for Plan::new.
pub fn protected(mask: &[bool]) -> Result<Vec<Gap>> {
    let frames = u32::try_from(mask.len()).map_err(|_| "mask too long")?;
    let mut start = None;
    let mut ranges = Vec::new();
    for (i, hit) in (0..=frames).zip(mask.iter().copied().chain([false])) {
        if hit {
            start.get_or_insert(i);
        } else if let Some(first) = start.take() {
            ranges.push(Gap { first, end: i });
        }
    }
    Ok(ranges)
}
