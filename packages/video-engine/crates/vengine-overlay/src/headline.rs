//! Staggered titles use the same clock in scene and episode overlays.
use crate::{MIN_PX, geo::Geo, prep::Prep};
use serde::Deserialize;
use tiny_skia::{FillRule, FilterQuality, Pixmap, PixmapPaint, PixmapRef, Transform};
use vengine_core::{
    TextBox, Theme, TimeRef,
    draw::{rounded_rect, solid_paint, with_alpha},
    effects::{ease, ease_out_back, prog},
};
use vengine_text::{Align, Layout, Run, Shadow, TextEngine, Weight};

#[derive(Deserialize, PartialEq)]
#[serde(rename_all = "snake_case")]
enum Variant {
    Hook,
    Chapter,
    Quote,
    Teaser,
    Closing,
}
#[derive(Default, Deserialize)]
#[serde(rename_all = "snake_case")]
enum Placement {
    Top,
    #[default]
    Center,
    Lower,
}
#[derive(Default, Deserialize)]
#[serde(rename_all = "snake_case")]
enum Entry {
    #[default]
    RiseMask,
    Pop,
}
#[derive(Default, Deserialize)]
#[serde(rename_all = "snake_case")]
enum Exit {
    #[default]
    Fade,
    Lift,
}

#[derive(Default, Deserialize)]
#[serde(deny_unknown_fields)]
struct Enter {
    #[serde(default)]
    fx: Entry,
    dur: Option<f32>,
    stagger: Option<f32>,
}
#[derive(Default, Deserialize)]
#[serde(deny_unknown_fields)]
struct Leave {
    #[serde(default)]
    fx: Exit,
    dur: Option<f32>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Spec {
    pub(crate) at: TimeRef,
    pub(crate) until: Option<TimeRef>,
    pub(crate) dur: Option<f32>,
    variant: Variant,
    main: Vec<String>,
    sub: Option<String>,
    eyebrow: Option<String>,
    ribbon: Option<String>,
    #[serde(default)]
    enter: Enter,
    #[serde(default)]
    exit: Leave,
    #[serde(default)]
    placement: Placement,
    #[serde(default)]
    scrim: bool,
    #[serde(default)]
    shadow: bool,
}

impl Spec {
    pub(crate) fn validate(&self) -> Result<(), String> {
        let max = if self.variant == Variant::Chapter {
            1
        } else {
            2
        };
        if self.main.is_empty()
            || self.main.len() > max
            || self
                .main
                .iter()
                .any(|s| s.trim().is_empty() || s.contains(['\r', '\n']))
        {
            return Err(format!("main needs 1 to {max} non-empty lines"));
        }
        if [self.dur, self.enter.dur, self.exit.dur]
            .into_iter()
            .flatten()
            .any(|d| !d.is_finite() || d <= 0.)
        {
            return Err("dur must be a positive number of seconds".into());
        }
        if self.enter.stagger.is_some_and(|v| !v.is_finite() || v < 0.) {
            return Err("enter.stagger must be zero or more seconds".into());
        }
        for (name, text) in [
            ("eyebrow", &self.eyebrow),
            ("ribbon", &self.ribbon),
            ("sub", &self.sub),
        ] {
            if text.as_ref().is_some_and(|t| t.trim().is_empty()) {
                return Err(format!("{name} is empty"));
            }
        }
        Ok(())
    }
    pub(crate) fn exit_duration(&self) -> f32 {
        self.exit.dur.unwrap_or(0.25)
    }
}

struct Row {
    layout: Layout,
    badge: bool,
    shadow: bool,
    overflow: bool,
}

fn rows(spec: &Spec, te: &TextEngine, theme: &Theme, g: Geo) -> Vec<Row> {
    let mut rows = Vec::new();
    let c = &theme.color;
    let width = g.w - 2. * g.side_margin() - 72. * g.s;
    let mut add = |text: String, px: f32, weight, color, max_lines, badge, shadow| {
        let runs = [Run { text, color }];
        let mut px = px * g.s;
        loop {
            let layout = te.layout(&runs, px, weight, width);
            let overflow = layout.lines > max_lines || layout.width > width;
            if !overflow || px <= MIN_PX * g.s {
                rows.push(Row {
                    layout,
                    badge,
                    shadow,
                    overflow,
                });
                break;
            }
            px = (px - 2. * g.s).max(MIN_PX * g.s);
        }
    };
    if let Some(s) = &spec.ribbon {
        add(s.clone(), 36., Weight::Bold, c.bg, 1, true, false)
    }
    if let Some(s) = &spec.eyebrow {
        let spaced = if spec.variant == Variant::Hook {
            s.chars()
                .map(|c| c.to_string())
                .collect::<Vec<_>>()
                .join("\u{2009}")
        } else {
            s.clone()
        };
        add(spaced, 36., Weight::Bold, c.accent, 1, false, false);
    }
    let (size, lines) = match spec.variant {
        Variant::Hook => (108., 2),
        Variant::Chapter => (90., 1),
        Variant::Quote => (76., 2),
        Variant::Teaser => (94., 2),
        Variant::Closing => (116., 2),
    };
    let mut main = spec.main.join("\n");
    if spec.variant == Variant::Quote {
        main = format!("“{main}”")
    }
    add(
        main,
        size,
        Weight::ExtraBold,
        c.ink,
        lines,
        false,
        spec.shadow,
    );
    if let Some(s) = &spec.sub {
        if spec.variant == Variant::Quote {
            add(s.clone(), 34., Weight::Medium, c.muted, 2, false, false)
        } else {
            add(s.clone(), 46., Weight::Bold, c.accent, 2, false, false)
        }
    }
    rows
}

// Retain one small transparent surface per row. Animated frames sample it without reshaping text.
struct Band {
    image: Pixmap,
    bounds: TextBox,
    x: f32,
    y: f32,
}
pub(crate) struct Headline {
    bands: Vec<Band>,
    at: f32,
    duration: f32,
    stagger: f32,
    rise: bool,
    lift: f32,
    scrim: Option<[u8; 4]>,
}

impl Headline {
    pub(crate) fn new(p: &Prep, s: &Spec, at: f32) -> Result<Self, String> {
        let g = p.g;
        let rows = rows(s, p.te, p.theme, g);
        let pad = 14. * g.s;
        let height = rows
            .iter()
            .map(|r| (r.layout.height + 2. * pad).ceil())
            .sum::<f32>();
        let top = if g.tall { g.h * 0.1 } else { g.side_margin() };
        let bottom = if g.tall { g.h * 0.52 } else { g.bottom_edge() };
        let free = bottom - top - height;
        if free < 0. {
            return Err(
                "Shorten the headline to fit above the captions at the minimum font size".into(),
            );
        }
        let mut y = top
            + match s.placement {
                Placement::Top => 0.,
                Placement::Center => free * 0.5,
                Placement::Lower => free,
            };
        let mut bands = Vec::new();
        for row in rows {
            let w = (row.layout.width + 64. * g.s).ceil();
            let h = (row.layout.height + 2. * pad).ceil();
            let mut image =
                Pixmap::new(w as u32, h as u32).ok_or("Cannot allocate headline layer")?;
            if row.badge {
                if let Some(path) = rounded_rect(0., 0., w, h, h / 2.) {
                    image.fill_path(
                        &path,
                        &solid_paint(p.theme.color.accent),
                        FillRule::Winding,
                        Transform::identity(),
                        None,
                    );
                }
            }
            let bounds = if row.shadow {
                p.te.draw_shadowed(
                    &mut image,
                    &row.layout,
                    w / 2.,
                    pad,
                    Align::Center,
                    1.,
                    Shadow {
                        dx: 0.,
                        dy: 3. * g.s,
                        blur: 4. * g.s,
                        opacity: 0.8,
                    },
                )
            } else {
                p.te.draw(&mut image, &row.layout, w / 2., pad, Align::Center, 1., 0.)
            };
            bands.push(Band {
                image,
                bounds,
                x: (g.w - w) / 2.,
                y,
            });
            y += h;
        }
        Ok(Self {
            bands,
            at,
            duration: s.enter.dur.or(s.dur).unwrap_or(0.35),
            stagger: s.enter.stagger.unwrap_or(0.08),
            rise: matches!(s.enter.fx, Entry::RiseMask),
            lift: if matches!(s.exit.fx, Exit::Lift) {
                24. * g.s
            } else {
                0.
            },
            scrim: s.scrim.then_some(p.theme.color.bg),
        })
    }
    pub(crate) fn draw(&self, pm: &mut Pixmap, t: f32, a: f32, push: &mut dyn FnMut(TextBox)) {
        let elapsed = t - self.at;
        if let Some(bg) = self.scrim {
            let opacity = 0.72 * a * ease(elapsed / self.duration);
            if let Some(rect) =
                tiny_skia::Rect::from_xywh(0., 0., pm.width() as f32, pm.height() as f32)
            {
                pm.fill_rect(
                    rect,
                    &solid_paint(with_alpha(bg, opacity)),
                    Transform::identity(),
                    None,
                );
            }
        }
        for (i, b) in self.bands.iter().enumerate() {
            let start = i as f32 * self.stagger;
            let u = prog(elapsed, start, start + self.duration);
            if u <= 0. {
                break;
            }
            let w = b.image.width();
            let h = b.image.height();
            let mut image = b.image.as_ref();
            let mut y = b.y - self.lift * (1. - a);
            let mut scale = 1.;
            if self.rise {
                // Only the top of the moving row is visible above its fixed baseline mask.
                let inset = b.bounds.y;
                let shown = (inset + (1. - (1. - u).powi(3)) * (h as f32 - inset))
                    .ceil()
                    .min(h as f32) as u32;
                let Some(part) = PixmapRef::from_bytes(b.image.data(), w, shown) else {
                    continue;
                };
                image = part;
                y += (h - shown) as f32;
            } else {
                scale = 0.82 + 0.18 * ease_out_back(u);
            }
            let x = b.x + w as f32 * (1. - scale) / 2.;
            y += h as f32 * (1. - scale) / 2.;
            pm.draw_pixmap(
                0,
                0,
                image,
                &PixmapPaint {
                    opacity: a * ease(u),
                    quality: FilterQuality::Bilinear,
                    ..Default::default()
                },
                Transform::from_row(scale, 0., 0., scale, x, y),
                None,
            );
            let mut bounds = b.bounds.clone();
            bounds.x = x + bounds.x * scale;
            bounds.y = y + bounds.y * scale;
            bounds.w *= scale;
            bounds.h = bounds.h.min((image.height() as f32 - b.bounds.y).max(0.)) * scale;
            if bounds.h > 0. {
                push(bounds)
            }
        }
    }
}

/// Check with the same shaping and line budgets as the renderer, including before audio is recorded.
pub fn warnings(ep: &vengine_core::Episode, themes: Option<&std::path::Path>) -> Vec<String> {
    let g = Geo::new(ep.format.aspect.size());
    let sets = std::iter::once(("episode".to_owned(), ep.overlays.as_slice())).chain(
        ep.scenes.iter().enumerate().filter_map(|(i, s)| {
            Some((
                format!("scene {}", i + 1),
                s.body.get("overlays")?.as_array()?.as_slice(),
            ))
        }),
    );
    let mut fonts = None;
    let mut out = Vec::new();
    for (name, items) in sets {
        for (i, item) in items.iter().enumerate() {
            if item["type"] != "headline"
                || item["aspect"]
                    .as_str()
                    .is_some_and(|a| (a == "9:16") != g.tall)
            {
                continue;
            }
            let Ok((_, crate::spec::Spec::Headline(spec))) = crate::spec::parse(item) else {
                continue;
            };
            if spec.validate().is_err() {
                continue;
            }
            let Some((theme, te)) = fonts
                .get_or_insert_with(|| {
                    let theme = vengine_core::load_theme(&ep.channel, themes).ok()?;
                    let te = TextEngine::new(&[
                        theme.font.medium.clone(),
                        theme.font.bold.clone(),
                        theme.font.extrabold.clone(),
                    ])
                    .ok()?;
                    Some((theme, te))
                })
                .as_ref()
            else {
                return vec!["Check the theme fonts before measuring the headline".into()];
            };
            if rows(&spec, te, theme, g).iter().any(|r| r.overflow) {
                out.push(format!("{name} overlays[{i}]: shorten the headline. It needs extra lines at the minimum size of {MIN_PX}px."))
            }
        }
    }
    out
}
