//! Date labels and milestone positions share a single resolved clock.
use crate::prep::{FADE_IN, Prep, resolve};
use serde::Deserialize;
use tiny_skia::{FillRule, Pixmap, Transform};
use vengine_core::{
    TextBox, TimeRef, Timeline,
    draw::{rounded_rect, solid_paint, with_alpha},
    effects::{ease, prog},
};
use vengine_text::{Align, Layout, TextEngine, Weight};

#[derive(Deserialize, Default, PartialEq)]
#[serde(rename_all = "lowercase")]
enum Edge {
    #[default]
    Top,
    Bottom,
}
#[derive(Deserialize, Default, PartialEq)]
#[serde(rename_all = "lowercase")]
enum Mode {
    #[default]
    Inclusive,
    Diff,
}
#[derive(Deserialize, Default, PartialEq)]
#[serde(rename_all = "lowercase")]
enum Scale {
    #[default]
    Time,
    Date,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Progress {
    show: bool,
    position: Option<Edge>,
    #[serde(default)]
    milestones: bool,
    #[serde(default)]
    scale: Scale,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Event {
    at: TimeRef,
    date: String,
    until: Option<TimeRef>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Spec {
    pub(crate) at: TimeRef,
    pub(crate) until: Option<TimeRef>,
    pub(crate) dur: Option<f32>,
    start: String,
    #[serde(default)]
    day_mode: Mode,
    date_format: Option<String>,
    day_suffix: Option<String>,
    #[serde(default)]
    position: Edge,
    #[serde(default)]
    scrim: bool,
    progress: Option<Progress>,
    events: Vec<Event>,
}

struct Date {
    year: u32,
    month: u32,
    day: u32,
    ordinal: u32,
}
impl Date {
    fn parse(s: &str) -> Result<Self, String> {
        let invalid = || format!("Expected a calendar date in YYYY-MM-DD, got {s:?}");
        if s.len() != 10
            || !s.bytes().enumerate().all(|(i, c)| {
                if i == 4 || i == 7 {
                    c == b'-'
                } else {
                    c.is_ascii_digit()
                }
            })
        {
            return Err(invalid());
        }
        let year: u32 = s[..4].parse().map_err(|_| invalid())?;
        let month: u32 = s[5..7].parse().map_err(|_| invalid())?;
        let day: u32 = s[8..].parse().map_err(|_| invalid())?;
        let leap = year % 4 == 0 && (year % 100 != 0 || year % 400 == 0);
        let lengths = [
            31,
            if leap { 29 } else { 28 },
            31,
            30,
            31,
            30,
            31,
            31,
            30,
            31,
            30,
            31,
        ];
        if year == 0 || !(1..=12).contains(&month) || day == 0 || day > lengths[month as usize - 1]
        {
            return Err(invalid());
        }
        let y = year - 1;
        let ordinal = y * 365 + y / 4 - y / 100
            + y / 400
            + lengths[..month as usize - 1].iter().sum::<u32>()
            + day;
        Ok(Self {
            year,
            month,
            day,
            ordinal,
        })
    }
    fn label(&self, s: &Spec, start: u32) -> Result<String, String> {
        let fmt = s.date_format.as_deref().unwrap_or("YYYY. M. D");
        let date = fmt
            .replace("YYYY", &format!("{:04}", self.year))
            .replace("MM", &format!("{:02}", self.month))
            .replace('M', &self.month.to_string())
            .replace("DD", &format!("{:02}", self.day))
            .replace('D', &self.day.to_string());
        if fmt.trim().is_empty()
            || date
                .chars()
                .any(|c| c.is_ascii_alphabetic() || c.is_control())
        {
            return Err("Use YYYY, M, MM, D or DD in date_format".into());
        }
        let days = self
            .ordinal
            .checked_sub(start)
            .ok_or("event date precedes start")?
            + u32::from(s.day_mode == Mode::Inclusive);
        Ok(format!(
            "{date} · {days}{}",
            s.day_suffix.as_deref().unwrap_or("일째")
        ))
    }
}

impl Spec {
    fn by_date(&self) -> bool {
        self.progress
            .as_ref()
            .is_some_and(|p| p.scale == Scale::Date)
    }
    fn labels(&self) -> Result<Vec<(u32, String)>, String> {
        if self.events.is_empty() {
            return Err("events must contain at least one date".into());
        }
        let start = Date::parse(&self.start)?.ordinal;
        let mut out = Vec::new();
        for (i, e) in self.events.iter().enumerate() {
            let d = Date::parse(&e.date).map_err(|msg| format!("events[{i}].date: {msg}"))?;
            if self.by_date() && out.last().is_some_and(|(prev, _)| *prev > d.ordinal) {
                return Err("date scale requires dates in ascending order".into());
            }
            let label = d.label(self, start)?;
            out.push((d.ordinal, label));
        }
        Ok(out)
    }
    pub(crate) fn validate(&self) -> Result<(), String> {
        self.labels()?;
        let mut last = None;
        for (i, e) in self.events.iter().enumerate() {
            if e.at.line.is_none() {
                if last.is_some_and(|t| t >= e.at.offset) {
                    return Err(format!("events[{i}].at must follow the previous event"));
                }
                last = Some(e.at.offset);
            }
            if let Some(u) = &e.until {
                if u.line == e.at.line
                    && u.anchor == e.at.anchor
                    && u.word == e.at.word
                    && u.offset <= e.at.offset
                {
                    return Err(format!("events[{i}].until must follow at"));
                }
            }
        }
        Ok(())
    }
    fn times(&self, tl: &Timeline) -> Result<Vec<(f32, Option<f32>)>, String> {
        let mut times = Vec::new();
        for (i, e) in self.events.iter().enumerate() {
            let pair = resolve(tl, &e.at, e.until.as_ref())
                .map_err(|msg| format!("events[{i}]: {msg}"))?;
            if times.last().is_some_and(|&(prev, _)| prev >= pair.0) {
                return Err(format!("events[{i}].at must follow the previous event"));
            }
            times.push(pair);
        }
        Ok(times)
    }
}

struct Mark {
    at: f32,
    until: Option<f32>,
    fraction: f32,
    label: Layout,
}
pub(crate) struct Hud {
    marks: Vec<Mark>,
    rail: Option<f32>,
    dots: bool,
    y: f32,
    scrim: bool,
    dur: f32,
    accent: [u8; 4],
    ink: [u8; 4],
    scale: f32,
}

fn fractions(times: &[(f32, Option<f32>)], labels: &[(u32, String)], date: bool) -> Vec<f32> {
    let n = times.len() - 1;
    (0..=n)
        .map(|i| {
            if n == 0 {
                1.
            } else if date && labels[n].0 > labels[0].0 {
                (labels[i].0 - labels[0].0) as f32 / (labels[n].0 - labels[0].0) as f32
            } else {
                prog(times[i].0, times[0].0, times[n].0)
            }
        })
        .collect()
}

impl Hud {
    pub(crate) fn new(p: &Prep, s: &Spec) -> Result<Self, String> {
        let labels = s.labels()?;
        let times = s.times(p.tl)?;
        let positions = fractions(&times, &labels, s.by_date());
        let g = p.g;
        let ink = p.theme.color.ink;
        let marks = times
            .into_iter()
            .zip(labels)
            .zip(positions)
            .map(|(((at, until), (_, label)), fraction)| Mark {
                at,
                until,
                fraction,
                label: p.layout(&label, 44. * g.s, Weight::Bold, ink, 1e6),
            })
            .collect();
        // Portrait captions can sit at 62% or 80% of the frame. Keep the rail above both.
        let bottom = if g.tall {
            g.h * 0.51
        } else {
            g.bottom_edge() - 24. * g.s
        };
        let top = if g.tall { g.h * 0.105 } else { 100. * g.s };
        let y = if s.position == Edge::Top {
            top + 36. * g.s
        } else {
            bottom - 72. * g.s
        };
        let rail = s.progress.as_ref().filter(|r| r.show).map(|r| {
            if r.position == Some(Edge::Top) {
                top - 36. * g.s
            } else {
                bottom
            }
        });
        Ok(Self {
            marks,
            rail,
            dots: s.progress.as_ref().is_some_and(|r| r.milestones),
            y,
            scrim: s.scrim,
            dur: s.dur.unwrap_or(FADE_IN),
            ink,
            accent: p.theme.color.accent,
            scale: g.s,
        })
    }
    pub(crate) fn draw(
        &self,
        te: &TextEngine,
        pm: &mut Pixmap,
        t: f32,
        a: f32,
        push: &mut dyn FnMut(TextBox),
    ) {
        let n = self.marks.partition_point(|m| m.at <= t);
        if n == 0 {
            return;
        }
        let m = &self.marks[n - 1];
        let s = self.scale;
        let center = pm.width() as f32 / 2.;
        let mut rect = |x, y, w: f32, h: f32, color, alpha| {
            if w > 0. {
                if let Some(path) = rounded_rect(x, y, w, h, w.min(h) / 2.) {
                    pm.fill_path(
                        &path,
                        &solid_paint(with_alpha(color, alpha)),
                        FillRule::Winding,
                        Transform::identity(),
                        None,
                    );
                }
            }
        };
        if let Some(y) = self.rail {
            let f = self.marks.get(n).map_or(m.fraction, |next| {
                m.fraction + (next.fraction - m.fraction) * prog(t, m.at, next.at)
            });
            let left = 100. * s;
            let width = 2. * (center - left);
            rect(left, y - 3. * s, width, 6. * s, self.ink, a * 0.48);
            rect(left, y - 3. * s, width * f, 6. * s, self.accent, a);
            if self.dots {
                for mark in &self.marks {
                    let c = if mark.at <= t { self.accent } else { self.ink };
                    rect(
                        left + width * mark.fraction - 8. * s,
                        y - 8. * s,
                        16. * s,
                        16. * s,
                        c,
                        a,
                    );
                }
            }
            rect(
                left + width * f - 11. * s,
                y - 11. * s,
                22. * s,
                22. * s,
                self.accent,
                a,
            );
        }
        if m.until.is_some_and(|end| t >= end) {
            return;
        }
        let alpha = if n > 1 && self.dur > 0. {
            a * ease(prog(t, m.at, m.at + self.dur))
        } else {
            a
        };
        if alpha <= 0. {
            return;
        }
        let y = self.y - m.label.height / 2.;
        if self.scrim {
            rect(
                center - m.label.width / 2. - 24. * s,
                y - 10. * s,
                m.label.width + 48. * s,
                m.label.height + 20. * s,
                [0, 0, 0, 180],
                alpha,
            );
        }
        push(te.draw(pm, &m.label, center, y, Align::Center, alpha, 2. * s));
    }
}

/// Extra diagnostics for the check command. Resolve speech anchors only when audio is available.
pub fn diagnostics(items: &[serde_json::Value], tl: Option<&Timeline>, tall: bool) -> Vec<String> {
    let mut out = Vec::new();
    for (i, item) in items.iter().enumerate() {
        if item["type"] != "chronology" {
            continue;
        }
        let Ok((_, crate::spec::Spec::Chronology(spec))) = crate::spec::parse(item) else {
            continue;
        };
        if let Some(tl) = tl {
            if let Err(e) = spec.times(tl) {
                out.push(format!("overlays[{i}](chronology): {e}"))
            }
        } else if let Ok(labels) = spec.labels() {
            let limit = if tall { 20 } else { 38 };
            // Bound the label in ems without loading a theme or fonts for a shallow check.
            if labels.iter().any(|(_, s)| {
                s.chars()
                    .map(|c| if c.is_ascii() { 0.65 } else { 1.0 })
                    .sum::<f32>()
                    > limit as f32
            }) {
                out.push(format!("overlays[{i}](chronology): date label may exceed the safe width. Shorten the date format or day suffix."))
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn dates_are_civil_not_durations() {
        let mut spec: Spec = serde_json::from_value(json!({"at":0,"start":"1950-06-25","events":[
            {"at":0,"date":"1950-06-25"},{"at":1,"date":"1950-06-28"},{"at":4,"date":"1950-07-01"}
        ]}))
        .unwrap();
        let labels = spec.labels().unwrap();
        assert_eq!(labels[0].1, "1950. 6. 25 · 1일째");
        assert_eq!(labels[1].1, "1950. 6. 28 · 4일째");
        assert_eq!(labels[2].1, "1950. 7. 1 · 7일째");
        let times = [(0., None), (1., None), (4., None)];
        assert_eq!(fractions(&times, &labels, false), [0., 0.25, 1.]);
        assert_eq!(fractions(&times, &labels, true), [0., 0.5, 1.]);
        assert_eq!(fractions(&times[..1], &labels[..1], true), [1.]);
        spec.day_mode = Mode::Diff;
        spec.date_format = Some("DD/MM/YYYY".into());
        spec.day_suffix = Some(" days".into());
        assert_eq!(spec.labels().unwrap()[2].1, "01/07/1950 · 6 days");
        let day = |s| Date::parse(s).unwrap().ordinal;
        assert_eq!(day("2024-03-01") - day("2024-02-28"), 2);
        assert_eq!(day("2000-03-01") - day("2000-02-29"), 1);
        assert_eq!(day("2025-01-01") - day("2024-12-31"), 1);
    }

    #[test]
    fn rejects_impossible_dates_and_out_of_order_events() {
        for bad in [
            "2024-02-30",
            "1900-02-29",
            "2024-2-05",
            "2024-00-10",
            "2024-13-01",
            "0000-01-01",
            "2024-05-00",
            "2024-04-31",
            "2024-11-12Z",
        ] {
            assert!(Date::parse(bad).is_err(), "{bad}");
        }
        let mut item = json!({"type":"chronology","start":"2024-01-01","events":[]});
        assert!(
            crate::validate(&json!([item]))
                .join("")
                .contains("at least one")
        );
        item["events"] = json!([{"at":2,"date":"2024-02-30"}]);
        assert!(
            crate::validate(&json!([item]))
                .join("")
                .contains("events[0].date")
        );
        for t in [1, 2] {
            item["events"] = json!([{"at":2,"date":"2024-01-01"},{"at":t,"date":"2024-01-02"}]);
            assert!(
                crate::validate(&json!([item]))
                    .join("")
                    .contains("events[1].at")
            );
        }
        item["events"] = json!([{"at":0,"date":"2024-02-29"}]);
        item["day_suffix"] = json!(" days");
        assert!(diagnostics(&[item.clone()], None, true).is_empty());
        item["day_suffix"] = json!("a very long suffix for a date label");
        assert!(crate::validate(&json!([item])).is_empty());
        assert_eq!(diagnostics(&[item], None, true).len(), 1);
    }
}
