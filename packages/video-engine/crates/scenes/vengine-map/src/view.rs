use crate::camera::{CamKey, angles};
use tiny_skia::Pixmap;

#[derive(Clone, Copy)]
pub(crate) struct View {
    cx: f32,
    cy: f32,
    sin: f32,
    cos: f32,
    pitch: f32,
    k: f32,
    scale: f32,
}

impl View {
    pub(crate) fn at(keys: &[CamKey], t: f32, w: f32, h: f32) -> Option<Self> {
        let (roll, tilt) = angles(keys, t);
        if roll == 0. && tilt == 0. {
            return None;
        }
        let (sin, cos) = roll.to_radians().sin_cos();
        let (s, pitch) = tilt.to_radians().sin_cos();
        let mut v = Self {
            cx: w / 2.,
            cy: h / 2.,
            sin,
            cos,
            pitch,
            k: s / (2.5 * w.max(h)),
            scale: 1.,
        };
        // Fit the inverse quadrilateral inside the painted plate, including tall frames.
        for x in [-v.cx, v.cx] {
            for y in [-v.cy, v.cy] {
                let (a, b) = v.inverse(x, y);
                v.scale = v.scale.max(a.abs() / v.cx).max(b.abs() / v.cy);
            }
        }
        Some(v)
    }

    fn inverse(&self, x: f32, y: f32) -> (f32, f32) {
        let b = y / self.pitch;
        let z = 1. + b * self.k;
        (
            (self.cos * x + self.sin * b) / z,
            (self.cos * b - self.sin * x) / z,
        )
    }

    pub(crate) fn point(&self, (x, y): (f32, f32)) -> Option<(f32, f32)> {
        let (x, y) = ((x - self.cx) * self.scale, (y - self.cy) * self.scale);
        let a = x * self.cos - y * self.sin;
        let b = x * self.sin + y * self.cos;
        let z = 1. - b * self.k;
        (z > 0.).then(|| (self.cx + a / z, self.cy + self.pitch * b / z))
    }

    pub(crate) fn warp(&self, pm: &mut Pixmap) {
        let src = pm.clone();
        let (w, h) = (pm.width() as usize, pm.height() as usize);
        for (i, out) in pm.data_mut().chunks_exact_mut(4).enumerate() {
            let (a, b) = self.inverse(
                (i % w) as f32 + 0.5 - self.cx,
                (i / w) as f32 + 0.5 - self.cy,
            );
            let x = (self.cx + a / self.scale - 0.5).clamp(0., (w - 1) as f32);
            let y = (self.cy + b / self.scale - 0.5).clamp(0., (h - 1) as f32);
            let (l, t) = (x as usize, y as usize);
            let (r, d) = ((l + 1).min(w - 1), (t + 1).min(h - 1));
            for (c, v) in out.iter_mut().enumerate() {
                let row = |j: usize| {
                    let sample = |k: usize| src.data()[(j * w + k) * 4 + c] as f32;
                    sample(l) * (1. - x.fract()) + sample(r) * x.fract()
                };
                *v = (row(t) * (1. - y.fract()) + row(d) * y.fract()).round() as u8;
            }
        }
    }
}

pub(crate) fn project(view: Option<View>, p: (f32, f32)) -> Option<(f32, f32)> {
    view.map_or(Some(p), |v| v.point(p))
}
