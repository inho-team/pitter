use super::Key;
use crate::{camera::Cam, draw::route_points};
use std::f64::consts::TAU;

type Point = (f64, f64);

fn lerp(a: Point, b: Point, t: f64) -> Point {
    (a.0 + (b.0 - a.0) * t, a.1 + (b.1 - a.1) * t)
}

struct Curve {
    points: Vec<Point>,
    knots: Vec<f64>,
}
impl Curve {
    fn new(key: &Key, closed: bool) -> Self {
        let mut points = route_points(&key.points);
        if closed && points.first() != points.last() {
            points.push(points[0])
        }
        points.dedup();
        let mut knots = vec![0.];
        let mut length = 0.;
        for w in points.windows(2) {
            length += (w[1].0 - w[0].0).hypot(w[1].1 - w[0].1);
            knots.push(length);
        }
        if length > 0. {
            for k in &mut knots {
                *k /= length;
            }
        }
        Self { points, knots }
    }
    fn sample(&self, u: f64) -> Point {
        let n = self.knots.partition_point(|&k| k < u);
        if n == 0 {
            return self.points[0];
        }
        if n == self.points.len() {
            return self.points[n - 1];
        }
        let t = (u - self.knots[n - 1]) / (self.knots[n] - self.knots[n - 1]);
        lerp(self.points[n - 1], self.points[n], t)
    }
}

pub(super) struct Segment {
    pairs: Vec<(Point, Point)>,
}

pub(super) fn segments(keys: &[Key], closed: bool) -> Vec<Segment> {
    let curves: Vec<_> = keys.iter().map(|k| Curve::new(k, closed)).collect();
    (0..curves.len().saturating_sub(1).max(1))
        .map(|i| {
            let a = &curves[i];
            let b = curves.get(i + 1).unwrap_or(a);
            // The union of normalized arc lengths retains every corner on both sides.
            // At most 2 * (2000 + 1) samples, independent of camera zoom.
            let mut knots = a.knots.clone();
            knots.extend_from_slice(&b.knots);
            knots.sort_by(f64::total_cmp);
            knots.dedup();
            let shift = ((a.points[0].0 - b.points[0].0) / TAU).round() * TAU;
            let pairs = knots
                .into_iter()
                .map(|u| {
                    let (x, y) = b.sample(u);
                    (a.sample(u), (x + shift, y))
                })
                .collect();
            Segment { pairs }
        })
        .collect()
}

impl Segment {
    pub(super) fn screen(&self, cam: &Cam, t: f32) -> Vec<(f32, f32)> {
        let (a, b) = self.pairs[0];
        let shift = ((cam.cx - lerp(a, b, t.into()).0) / TAU).round() * TAU;
        self.pairs
            .iter()
            .map(|&(a, b)| {
                let (x, y) = lerp(a, b, t.into());
                cam.scr(x + shift, y)
            })
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use vengine_core::TimeRef;

    #[test]
    fn corners_survive_unequal_sampling_and_the_date_line_takes_the_short_path() {
        let keys = [
            Key {
                at: TimeRef::abs(0.),
                points: vec![[178., 0.], [179., 2.], [-179., 0.]],
            },
            Key {
                at: TimeRef::abs(1.),
                points: vec![[-179., 0.], [-177., 0.]],
            },
        ];
        let cam = Cam {
            cx: TAU / 2.,
            cy: 0.,
            s: 1000.,
            w: 1920.,
            h: 1080.,
        };
        let frames = segments(&keys, false);
        let segment = &frames[0];
        let first = segment.screen(&cam, 0.);
        assert_eq!(first.len(), 3);
        assert_eq!(first[1], cam.geo(179., 2.));
        let middle = segment.screen(&cam, 0.5);
        let last = segment.screen(&cam, 1.);
        for i in 0..3 {
            assert!((middle[i].0 - 960.).abs() < 50.);
            assert!((middle[i].1 - (first[i].1 + last[i].1) * 0.5).abs() < 0.001);
        }
    }

    #[test]
    fn a_single_polygon_is_closed_and_stationary() {
        let key = Key {
            at: TimeRef::abs(0.),
            points: vec![[0., 0.], [1., 0.], [0., 1.]],
        };
        let cam = Cam {
            cx: 0.,
            cy: 0.,
            s: 1000.,
            w: 1080.,
            h: 1920.,
        };
        let frames = segments(&[key], true);
        let a = frames[0].screen(&cam, 0.);
        assert_eq!(a.len(), 4);
        assert_eq!(a.first(), a.last());
        assert_eq!(a, frames[0].screen(&cam, 1.));
    }
}
