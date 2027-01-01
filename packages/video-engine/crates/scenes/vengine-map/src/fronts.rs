//! Time-varying boundaries projected with the same Mercator camera as routes.
mod geometry;

use crate::{
    camera::Cam,
    countries::{Country, WRAPS, country_path},
    marks::caption_band,
    plates::{paint, polyline, stroke},
};
use geometry::Segment;
use serde::Deserialize;
use std::sync::Arc;
use tiny_skia::{FillRule, Mask, PathBuilder, Pixmap, Rect, StrokeDash, Transform};
use vengine_core::{
    Theme, TimeRef, Timeline,
    draw::parse_hex,
    effects::{EXIT_FADE, ease, exit_alpha, prog},
};
use vengine_text::Layout;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Key {
    at: TimeRef,
    points: Vec<[f64; 2]>,
}

#[derive(Deserialize, Clone, Copy)]
#[serde(rename_all = "lowercase")]
enum Side {
    North,
    South,
    East,
    West,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Fill {
    side: Option<Side>,
    color: Option<String>,
    opacity: Option<f32>,
    #[serde(default)]
    land_only: bool,
}

#[derive(Deserialize, Default)]
#[serde(deny_unknown_fields)]
struct Style {
    color: Option<String>,
    width: Option<f32>,
    glow: Option<f32>,
    dash: Option<Vec<f32>>,
    label: Option<String>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Front {
    at: Option<TimeRef>,
    until: Option<TimeRef>,
    keys: Vec<Key>,
    #[serde(default)]
    ease: bool,
    #[serde(default)]
    line: Style,
    ghost: Option<Style>,
    fill: Option<Fill>,
}

impl Front {
    pub(crate) fn label(&self) -> Option<&str> {
        self.ghost.as_ref()?.label.as_deref()
    }
    fn closed(&self) -> bool {
        self.fill.as_ref().is_some_and(|f| f.side.is_none())
            || self
                .keys
                .first()
                .is_some_and(|k| k.points.first() == k.points.last())
    }

    pub(crate) fn validate(&self) -> Result<(), String> {
        if self.keys.is_empty() {
            return Err("keys needs at least one key".into());
        }
        let mut last = None;
        for (i, key) in self.keys.iter().enumerate() {
            let path = format!("keys[{i}].points");
            let points = &key.points;
            if !(2..=2000).contains(&points.len()) {
                return Err(format!("{path} needs 2 to 2000 points"));
            }
            for (j, &[lon, lat]) in points.iter().enumerate() {
                if !(-180.0..=180.).contains(&lon) || !(-85.0..=85.).contains(&lat) {
                    return Err(format!(
                        "{path}[{j}] needs longitude -180..180 and latitude -85..85"
                    ));
                }
            }
            let first = points[0];
            let Some(second) = points.iter().find(|&&p| p != first) else {
                return Err(format!("{path} needs distinct points"));
            };
            if self.closed()
                && !points.iter().any(|p| {
                    (p[0] - first[0]) * (second[1] - first[1])
                        != (p[1] - first[1]) * (second[0] - first[0])
                })
            {
                return Err(format!(
                    "{path} needs at least three non-collinear points for a polygon"
                ));
            }
            if key.at.line.is_none() {
                if last.is_some_and(|t| key.at.offset <= t) {
                    return Err(format!("keys[{i}].at must be later than the previous key"));
                }
                last = Some(key.at.offset);
            }
        }
        if let Some(f) = &self.fill {
            if f.opacity.is_some_and(|a| !(0.0..=1.).contains(&a)) {
                return Err("fill.opacity must be in 0..1".into());
            }
            if f.color.as_deref().is_some_and(|c| parse_hex(c).is_none()) {
                return Err("fill.color needs #RRGGBB".into());
            }
        }
        if self.label().is_some_and(|s| s.trim().is_empty()) {
            return Err("ghost.label cannot be empty".into());
        }
        if self.line.label.is_some() {
            return Err("use ghost.label for the previous line".into());
        }
        for (name, s) in [("line", Some(&self.line)), ("ghost", self.ghost.as_ref())] {
            let Some(s) = s else { continue };
            if s.color.as_deref().is_some_and(|c| parse_hex(c).is_none()) {
                return Err(format!("{name}.color needs #RRGGBB"));
            }
            if s.width.is_some_and(|w| !(w > 0. && w <= 100.)) {
                return Err(format!("{name}.width must be positive and at most 100"));
            }
            if s.glow.is_some_and(|w| !(0.0..=200.).contains(&w)) {
                return Err(format!("{name}.glow must be in 0..200"));
            }
            if s.dash.as_ref().is_some_and(|d| {
                d.is_empty() || d.len() % 2 != 0 || d.iter().any(|n| !n.is_finite() || *n < 1.)
            }) {
                return Err(format!(
                    "{name}.dash needs pairs of lengths of at least one pixel"
                ));
            }
        }
        if let (Some(at), Some(until)) = (
            self.at
                .as_ref()
                .or_else(|| self.keys.first().map(|k| &k.at)),
            self.until.as_ref(),
        ) {
            if at.line.is_none() && until.line.is_none() && until.offset <= at.offset {
                return Err("until must follow at".into());
            }
        }
        Ok(())
    }
    fn times(&self, tl: &Timeline) -> Result<Vec<f32>, String> {
        let times: Vec<_> = self.keys.iter().map(|k| tl.resolve(&k.at)).collect();
        if let Some(i) = times.windows(2).position(|w| w[1] <= w[0]) {
            return Err(format!(
                "keys[{}].at must be later than the previous key",
                i + 1
            ));
        }
        if self
            .until
            .as_ref()
            .is_some_and(|u| tl.resolve(u) <= self.at.as_ref().map_or(times[0], |t| tl.resolve(t)))
        {
            return Err("until must follow at".into());
        }
        Ok(times)
    }
}

pub fn timing_errors(body: &serde_json::Value, tl: &Timeline) -> Vec<String> {
    let mut errors = Vec::new();
    for (i, item) in body["fronts"].as_array().into_iter().flatten().enumerate() {
        if let Ok(f) = serde_json::from_value::<Front>(item.clone()) {
            if !f.keys.is_empty() {
                if let Err(e) = f.times(tl) {
                    errors.push(format!("fronts[{i}].{e}"))
                }
            }
        }
    }
    errors
}

struct Pen {
    color: [u8; 4],
    width: f32,
    glow: f32,
    dash: Option<StrokeDash>,
}
impl Pen {
    fn new(style: &Style, default: [u8; 4], ghost: bool) -> Self {
        let dash = style
            .dash
            .clone()
            .or_else(|| ghost.then(|| vec![8., 8.]))
            .and_then(|v| StrokeDash::new(v, 0.));
        Self {
            color: style
                .color
                .as_deref()
                .and_then(parse_hex)
                .unwrap_or(default),
            width: style.width.unwrap_or(if ghost { 2. } else { 5. }),
            glow: style.glow.unwrap_or(0.),
            dash,
        }
    }
    fn draw(&self, pm: &mut Pixmap, points: &[(f32, f32)], alpha: f32) {
        let Some(path) = polyline(points) else { return };
        for (spread, opacity) in [(1., 0.12), (0.45, 0.25), (0., 1.)] {
            if spread > 0. && self.glow == 0. {
                continue;
            }
            let mut brush = stroke(self.width + spread * self.glow);
            brush.dash = self.dash.clone();
            pm.stroke_path(
                &path,
                &paint(self.color, alpha * opacity),
                &brush,
                Transform::identity(),
                None,
            );
        }
    }
}

struct Area {
    side: Option<Side>,
    color: [u8; 4],
    opacity: f32,
    land_only: bool,
}
struct Track {
    at: f32,
    until: Option<f32>,
    times: Vec<f32>,
    segments: Vec<Segment>,
    smooth: bool,
    line: Pen,
    ghost: Option<Pen>,
    label: Option<Layout>,
    fill: Option<Area>,
}

pub(crate) struct Fronts {
    tracks: Vec<Track>,
    land: Option<Arc<Vec<Country>>>,
}

impl Fronts {
    pub(crate) fn prepare(
        specs: &[Front],
        tl: &Timeline,
        theme: &Theme,
        countries: &Arc<Vec<Country>>,
        layout: &impl Fn(&str) -> Option<Layout>,
    ) -> crate::Result<Self> {
        let colors = &theme.color;
        let mut tracks = Vec::new();
        let mut land = None;
        for (index, s) in specs.iter().enumerate() {
            let times = s
                .times(tl)
                .map_err(|msg| vengine_core::Error::Scene(format!("fronts[{index}].{msg}")))?;
            let segments = geometry::segments(&s.keys, s.closed());
            let fill = s.fill.as_ref().map(|f| {
                if f.land_only {
                    land = Some(Arc::clone(countries))
                }
                Area {
                    side: f.side,
                    color: f
                        .color
                        .as_deref()
                        .and_then(parse_hex)
                        .unwrap_or(colors.highlight),
                    opacity: f.opacity.unwrap_or(0.45),
                    land_only: f.land_only,
                }
            });
            tracks.push(Track {
                at: s.at.as_ref().map_or(times[0], |t| tl.resolve(t)),
                until: s.until.as_ref().map(|t| tl.resolve(t)),
                times,
                segments,
                smooth: s.ease,
                line: Pen::new(&s.line, colors.accent, false),
                ghost: s.ghost.as_ref().map(|g| Pen::new(g, colors.muted, true)),
                label: s.label().and_then(layout),
                fill,
            });
        }
        Ok(Self { tracks, land })
    }
}

fn area_mask(pm: &Pixmap, cam: &Cam, land: Option<&[Country]>) -> Option<Mask> {
    let (w, h) = (pm.width() as f32, pm.height() as f32);
    let margin = w.min(h) * 0.06;
    let bottom = caption_band(w, h).0;
    let safe = PathBuilder::from_rect(Rect::from_xywh(
        margin,
        margin,
        w - 2. * margin,
        bottom - margin,
    )?);
    let mut mask = Mask::new(pm.width(), pm.height())?;
    if let Some(countries) = land {
        for c in countries {
            for off in WRAPS {
                if let Some(path) = country_path(c, cam, off) {
                    mask.fill_path(&path, FillRule::EvenOdd, true, Transform::identity());
                }
            }
        }
        mask.intersect_path(&safe, FillRule::Winding, false, Transform::identity());
    } else {
        mask.fill_path(&safe, FillRule::Winding, false, Transform::identity())
    }
    Some(mask)
}

impl Area {
    fn draw(&self, pm: &mut Pixmap, pts: &[(f32, f32)], alpha: f32, mask: &Mask) {
        let first = pts[0];
        let mut path = PathBuilder::new();
        path.move_to(first.0, first.1);
        for &(x, y) in &pts[1..] {
            path.line_to(x, y)
        }
        if let Some(side) = self.side {
            let last = pts[pts.len() - 1];
            let close = |(x, y)| match side {
                Side::North => (x, 0.),
                Side::South => (x, pm.height() as f32),
                Side::West => (0., y),
                Side::East => (pm.width() as f32, y),
            };
            for (x, y) in [close(last), close(first)] {
                path.line_to(x, y)
            }
        }
        path.close();
        if let Some(p) = path.finish() {
            pm.fill_path(
                &p,
                &paint(self.color, self.opacity * alpha),
                FillRule::EvenOdd,
                Transform::identity(),
                Some(mask),
            );
        }
    }
}

impl Fronts {
    pub(crate) fn draw<'a>(
        &'a self,
        pm: &mut Pixmap,
        cam: &Cam,
        t: f32,
        labels: &mut Vec<(&'a Layout, (f32, f32), f32)>,
    ) {
        let mut safe = None;
        let mut land = None;
        for track in &self.tracks {
            if t < track.at {
                continue;
            }
            let alpha = exit_alpha(t, track.until, EXIT_FADE);
            if alpha <= 0. {
                continue;
            }
            let i = track
                .times
                .partition_point(|&time| time < t)
                .saturating_sub(1)
                .min(track.segments.len() - 1);
            let u = track
                .times
                .get(i + 1)
                .map_or(0., |&end| prog(t, track.times[i], end));
            let segment = &track.segments[i];
            let pts = segment.screen(cam, if track.smooth { ease(u) } else { u });
            if let Some(fill) = &track.fill {
                let mask = if fill.land_only {
                    land.get_or_insert_with(|| {
                        self.land.as_ref().and_then(|c| area_mask(pm, cam, Some(c)))
                    })
                } else {
                    safe.get_or_insert_with(|| area_mask(pm, cam, None))
                };
                if let Some(mask) = mask {
                    fill.draw(pm, &pts, alpha, mask)
                }
            }
            if let Some(ghost) = &track.ghost {
                if u > 0. {
                    let old = segment.screen(cam, 0.);
                    ghost.draw(pm, &old, alpha);
                    if let Some(label) = &track.label {
                        let x = (cam.w as f32 - label.width) / 2.;
                        let midpoints = old.windows(2).map(|pair| {
                            ((pair[0].0 + pair[1].0) / 2., (pair[0].1 + pair[1].1) / 2.)
                        });
                        if let Some(pos) = midpoints.chain(old.iter().copied()).find(|&(px, py)| {
                            (px - cam.w as f32 / 2.).abs() + 18. < x
                                && py > label.height
                                && py + label.height < caption_band(cam.w as f32, cam.h as f32).0
                        }) {
                            labels.push((label, pos, alpha));
                        }
                    }
                }
            }
            track.line.draw(pm, &pts, alpha);
        }
    }
}
