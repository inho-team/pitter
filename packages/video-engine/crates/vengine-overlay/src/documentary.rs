use crate::prep::Prep;
use crate::spec::px36;
use serde::Deserialize;
use tiny_skia::{FillRule, Pixmap, Transform};
use vengine_core::draw::{rounded_rect, solid_paint, with_alpha};
use vengine_core::effects::{ease, prog};
use vengine_core::{TextBox, TimeRef};
use vengine_text::{Align, Layout, TextEngine, Weight};

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Document {
    pub at: TimeRef,
    pub until: Option<TimeRef>,
    pub dur: Option<f32>,
    #[serde(default = "px36")]
    pub px: f32,
    x: f32,
    y: f32,
    w: f32,
    content: Content,
}

#[derive(Deserialize)]
#[serde(rename_all = "snake_case")]
enum Content {
    Comparison(Vec<Pair>),
    Hypotheses(Vec<Hypothesis>),
    Disclosure(String),
    SourceTimeline(Vec<Source>),
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Pair {
    left: String,
    right: String,
    at: TimeRef,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Source {
    date: String,
    title: String,
    license: String,
    at: TimeRef,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Hypothesis {
    label: String,
    states: Vec<Change>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Change {
    at: TimeRef,
    state: Lamp,
}
#[derive(Deserialize, Clone, Copy)]
#[serde(rename_all = "lowercase")]
enum Lamp {
    On,
    Partial,
    Off,
}

impl Document {
    pub fn validate(&self) -> Result<(), String> {
        if !(self.x >= 0.
            && self.y >= 0.
            && self.y < 1.
            && self.w > 0.
            && self.x + self.w <= 1.
            && self.px.is_finite())
        {
            return Err("panel must fit inside the frame".into());
        }
        let blank = |s: &str| s.trim().is_empty() || s.len() > 4096;
        let invalid = match &self.content {
            Content::Comparison(rows) => {
                !(1..=12).contains(&rows.len())
                    || rows.iter().any(|r| blank(&r.left) || blank(&r.right))
            }
            Content::Hypotheses(rows) => {
                !(1..=12).contains(&rows.len())
                    || rows
                        .iter()
                        .any(|r| blank(&r.label) || !(1..=128).contains(&r.states.len()))
            }
            Content::Disclosure(text) => blank(text),
            Content::SourceTimeline(rows) => {
                !(1..=12).contains(&rows.len())
                    || rows
                        .iter()
                        .any(|r| blank(&r.date) || blank(&r.title) || blank(&r.license))
            }
        };
        if invalid {
            return Err("use 1 to 12 rows with nonempty text (up to 4096 bytes) and 1 to 128 states per hypothesis".into());
        }
        Ok(())
    }
}

struct Row {
    at: f32,
    y: f32,
    h: f32,
    left: Layout,
    right: Option<Layout>,
    states: Vec<(f32, Lamp)>,
}

pub(crate) struct Board {
    x: f32,
    w: f32,
    pad: f32,
    rows: Vec<Row>,
}

const GOLD: [u8; 4] = [255, 202, 100, 255];
const WHITE: [u8; 4] = [245, 248, 255, 255];

impl Board {
    pub fn new(p: &Prep, s: &Document, at: f32) -> Result<Self, String> {
        let g = p.g;
        let px = s.px * g.s;
        let pad = px * 0.5;
        let w = s.w * g.w;
        let mut y = s.y * g.h;
        let until = s
            .until
            .as_ref()
            .map(|t| p.tl.resolve(t))
            .unwrap_or(f32::INFINITY);
        let mut rows: Vec<Row> = Vec::new();
        let mut add = |time: f32,
                       left: &str,
                       right: Option<&str>,
                       states: Vec<(f32, Lamp)>|
         -> Result<(), String> {
            if time < at
                || time >= until
                || (states.is_empty() && rows.last().is_some_and(|r| time <= r.at))
            {
                return Err("row times must increase within the overlay".into());
            }
            let room = if right.is_some() { w / 2. } else { w } - pad * 2.;
            if room < px * 2. {
                return Err("increase the panel width".into());
            }
            let left = p.layout(
                left.trim(),
                px,
                Weight::Bold,
                if right.is_some() { GOLD } else { WHITE },
                room,
            );
            let right = right.map(|v| p.layout(v.trim(), px, Weight::Medium, WHITE, room));
            let h = left.height.max(right.as_ref().map_or(0., |l| l.height)) + pad * 2.;
            if y + h > g.h
                || left.width > room + 0.5
                || right.as_ref().is_some_and(|l| l.width > room + 0.5)
            {
                return Err(
                    "text exceeds the panel. Shorten it or increase the available space".into(),
                );
            }
            rows.push(Row {
                at: time,
                y,
                h,
                left,
                right,
                states,
            });
            y += h + pad * 0.35;
            Ok(())
        };
        match &s.content {
            Content::Comparison(items) => {
                for item in items {
                    add(
                        p.tl.resolve(&item.at),
                        &item.left,
                        Some(&item.right),
                        vec![],
                    )?
                }
            }
            Content::Disclosure(text) => add(at, text, None, vec![])?,
            Content::SourceTimeline(items) => {
                for item in items {
                    let details = format!("{}\n{}", item.title, item.license);
                    add(p.tl.resolve(&item.at), &item.date, Some(&details), vec![])?
                }
            }
            Content::Hypotheses(items) => {
                for item in items {
                    let states: Vec<_> = item
                        .states
                        .iter()
                        .map(|c| (p.tl.resolve(&c.at), c.state))
                        .collect();
                    if states.windows(2).any(|s| s[0].0 >= s[1].0)
                        || states.iter().any(|(t, _)| *t < at || *t >= until)
                    {
                        return Err("lamp times must increase within the overlay".into());
                    }
                    add(at, &item.label, None, states)?
                }
            }
        }
        let w = if let Content::Disclosure(_) = &s.content {
            rows.first().map_or(w, |r| (r.left.width + pad * 2.).min(w))
        } else {
            w
        };
        Ok(Self {
            x: s.x * g.w,
            w,
            pad,
            rows,
        })
    }

    pub fn draw(
        &self,
        te: &TextEngine,
        pm: &mut Pixmap,
        t: f32,
        a: f32,
        push: &mut dyn FnMut(TextBox),
    ) {
        for (i, r) in self.rows.iter().enumerate() {
            if t < r.at {
                continue;
            }
            let alpha = if r.right.is_some() {
                a * ease(prog(t, r.at, r.at + 0.22))
            } else {
                a
            };
            let active = self.rows.get(i + 1).is_none_or(|next| next.at > t);
            let (color, strength) = if r.states.is_empty() {
                (if active { GOLD } else { [95, 128, 164, 255] }, 1.)
            } else {
                match r
                    .states
                    .iter()
                    .rev()
                    .find(|(time, _)| *time <= t)
                    .map(|(_, v)| v)
                {
                    Some(Lamp::On) => ([94, 230, 173, 255], 1.),
                    Some(Lamp::Partial) => ([247, 164, 65, 255], 0.5),
                    _ => ([101, 109, 126, 255], 0.),
                }
            };
            let fill = |pm: &mut Pixmap, x, w, h, hue, radius| {
                if let Some(path) = rounded_rect(x, r.y, w, h, radius) {
                    pm.fill_path(
                        &path,
                        &solid_paint(with_alpha(hue, alpha)),
                        FillRule::Winding,
                        Transform::identity(),
                        None,
                    );
                }
            };
            fill(pm, self.x, self.w, r.h, [14, 23, 38, 237], self.pad * 0.45);
            // Vary length as well as color so the three states survive grayscale playback.
            if strength < 1. {
                fill(
                    pm,
                    self.x,
                    self.pad * 0.75,
                    r.h,
                    [66, 74, 91, 255],
                    self.pad * 0.18,
                );
            }
            if strength > 0. {
                fill(
                    pm,
                    self.x,
                    self.pad * 0.75,
                    r.h * strength,
                    color,
                    self.pad * 0.18,
                );
            }
            let draw = |pm: &mut Pixmap, l: &Layout, x| {
                te.draw(
                    pm,
                    l,
                    x + self.pad,
                    r.y + (r.h - l.height) / 2.,
                    Align::Left,
                    alpha,
                    0.,
                )
            };
            push(draw(pm, &r.left, self.x));
            if let Some(l) = &r.right {
                push(draw(pm, l, self.x + self.w / 2.))
            }
        }
    }
}
