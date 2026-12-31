//! Baked motion in scene coordinates. Sampling has no dependence on previous frames.
use crate::batches::Instance;
use glam::{Quat, Vec3};
use serde::Deserialize;

const MAX_OBJECTS: usize = 16384;
const MAX_SAMPLES: usize = 262144;

// Bound the nested JSON before Config clones the body or allocates typed tracks.
pub fn budget(value: &serde_json::Value) -> Result<(), String> {
    check_budget(value, 64 * 1024 * 1024)
}
fn check_budget(value: &serde_json::Value, mut remaining: usize) -> Result<(), String> {
    fn count(v: &serde_json::Value, left: &mut usize, depth: u8) -> Option<()> {
        use serde_json::Value::*;
        *left = left.checked_sub(std::mem::size_of::<serde_json::Value>())?;
        let depth = depth.checked_sub(1)?;
        match v {
            Object(map) => {
                for (key, x) in map {
                    *left = left.checked_sub(key.len() + 64)?;
                    count(x, left, depth)?;
                }
            }
            Array(a) => {
                for x in a {
                    count(x, left, depth)?;
                }
            }
            String(s) => *left = left.checked_sub(s.len())?,
            _ => {}
        }
        Some(())
    }

    count(value, &mut remaining, 12)
        .ok_or_else(|| "replay exceeds the 64 MiB memory budget or nesting limit".into())
}

#[derive(Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Replay {
    pub badge: Option<Badge>,
    tracks: Vec<Track>,
}
#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Badge {
    Simulation,
    Estimate,
}

#[derive(Clone, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
enum Track {
    Instances { frames: Vec<Frame> },
    Polyline { width: f32, points: Vec<Knot> },
    Scatter { points: Vec<Point> },
}
#[derive(Clone, Deserialize)]
#[serde(deny_unknown_fields)]
struct Frame {
    t: f32,
    objects: Vec<Object>,
}
#[derive(Clone, Deserialize)]
#[serde(deny_unknown_fields)]
struct Object {
    position: [f32; 3],
    #[serde(default)]
    rotation: [f32; 3],
    #[serde(default = "unit")]
    scale: [f32; 3],
    #[serde(default = "white")]
    color: [f32; 4],
}
fn unit() -> [f32; 3] {
    [1.; 3]
}
fn white() -> [f32; 4] {
    [1.; 4]
}
#[derive(Clone, Deserialize)]
#[serde(deny_unknown_fields)]
struct Knot {
    t: f32,
    position: [f32; 3],
    #[serde(default = "white")]
    color: [f32; 4],
}
#[derive(Clone, Deserialize)]
#[serde(deny_unknown_fields)]
struct Point {
    position: [f32; 3],
    density: f32,
}
fn valid(p: [f32; 3], c: [f32; 4]) -> bool {
    p.iter().all(|x| x.abs() <= 1e7) && c.iter().all(|x| (0.0..=1.).contains(x))
}
fn times(keys: impl Iterator<Item = f32>) -> bool {
    let mut last = -1.;
    keys.into_iter().all(|t| {
        let ok = (0.0..=1.).contains(&t) && t > last;
        last = t;
        ok
    })
}
fn length(x: f32) -> bool {
    (0.001..=1e6).contains(&x)
}
impl Replay {
    pub fn capacity(&self) -> Result<usize, String> {
        if self.tracks.is_empty() || self.tracks.len() > 128 {
            return Err("replay needs 1 to 128 tracks".into());
        }
        let mut count = 0;
        let mut samples = 0;
        for (i, track) in self.tracks.iter().enumerate() {
            let ok = match track {
                Track::Instances { frames } => {
                    let n = frames.first().map_or(0, |f| f.objects.len());
                    count += n;
                    samples += frames.len() * n;
                    n > 0
                        && times(frames.iter().map(|f| f.t))
                        && frames.iter().all(|f| {
                            f.objects.len() == n
                                && f.objects.iter().all(|o| {
                                    valid(o.position, o.color)
                                        && o.rotation.iter().all(|a| a.abs() <= 360000.)
                                        && o.scale.into_iter().all(length)
                                })
                        })
                }
                Track::Polyline { width, points } => {
                    count += points.len().saturating_sub(1);
                    samples += points.len();
                    length(*width)
                        && points.len() >= 2
                        && times(points.iter().map(|p| p.t))
                        && points.iter().all(|p| valid(p.position, p.color))
                }
                Track::Scatter { points } => {
                    count += points.len();
                    samples += points.len();
                    !points.is_empty() && points.iter().all(|p| valid(p.position, [p.density; 4]))
                }
            };
            if !ok {
                return Err(format!(
                    "invalid replay track {i}: check increasing times, object counts, transforms and colors"
                ));
            }
            if count > MAX_OBJECTS {
                return Err("replay exceeds 16384 instances per frame".into());
            }
            if samples > MAX_SAMPLES {
                return Err("replay exceeds 262144 baked samples".into());
            }
        }
        Ok(count)
    }

    pub fn bounds(&self, f: &mut dyn FnMut(Vec3)) {
        let mut include = |p: [f32; 3], r: f32| {
            f(Vec3::from(p) - Vec3::splat(r));
            f(Vec3::from(p) + Vec3::splat(r));
        };
        for track in &self.tracks {
            match track {
                Track::Instances { frames } => {
                    for o in frames.iter().flat_map(|k| &k.objects) {
                        include(o.position, Vec3::from(o.scale).length() * 0.5);
                    }
                }
                Track::Polyline { width, points } => {
                    for p in points {
                        include(p.position, *width);
                    }
                }
                Track::Scatter { points } => {
                    for p in points {
                        include(p.position, 1.);
                    }
                }
            }
        }
    }

    pub fn sample(&self, t: f32) -> Vec<Instance> {
        let mut out = Vec::new();
        for track in &self.tracks {
            match track {
                Track::Instances { frames } => {
                    let next = frames.partition_point(|f| f.t <= t);
                    if next == 0 {
                        continue;
                    }
                    let a = &frames[next - 1];
                    let b = frames.get(next).unwrap_or(a);
                    let u = if a.t == b.t {
                        0.
                    } else {
                        (t - a.t) / (b.t - a.t)
                    };
                    for (x, y) in a.objects.iter().zip(&b.objects) {
                        out.push(Instance::new(
                            Vec3::from(x.position).lerp(y.position.into(), u),
                            rotation(x).slerp(rotation(y), u),
                            Vec3::from(x.scale).lerp(y.scale.into(), u),
                            tint(x.color, y.color, u),
                        ));
                    }
                }
                Track::Polyline { points, width } => {
                    for pair in points.windows(2) {
                        let (a, b) = (&pair[0], &pair[1]);
                        if t <= a.t {
                            break;
                        }
                        let u = ((t - a.t) / (b.t - a.t)).min(1.);
                        let start = Vec3::from(a.position);
                        let delta = (Vec3::from(b.position) - start) * u;
                        if let Some(dir) = delta.try_normalize() {
                            out.push(Instance::new(
                                start + delta * 0.5,
                                Quat::from_rotation_arc(Vec3::Z, dir),
                                Vec3::new(*width, *width, delta.length()),
                                tint(a.color, b.color, u),
                            ));
                        }
                    }
                }
                Track::Scatter { points } => {
                    for p in points {
                        let d = p.density;
                        out.push(Instance::new(
                            p.position.into(),
                            Quat::IDENTITY,
                            Vec3::new(1., 1., 0.05),
                            [d, 0.25, 1. - d, 1.],
                        ));
                    }
                }
            }
        }
        out.retain(|i| i.color[3] > 0.);
        out
    }
}
fn tint(a: [f32; 4], b: [f32; 4], u: f32) -> [f32; 4] {
    glam::Vec4::from(a).lerp(b.into(), u).to_array()
}
fn rotation(o: &Object) -> Quat {
    let [x, y, z] = o.rotation.map(f32::to_radians);
    Quat::from_euler(glam::EulerRot::XYZ, x, y, z)
}

#[cfg(test)]
#[test]
fn replay_rejects_memory_overflow_before_deserialization() {
    let payload = serde_json::json!({"tracks":[["x".repeat(1024)]]});
    assert!(check_budget(&payload, 1024).unwrap_err().contains("64 MiB"));
    assert!(budget(&payload).is_ok());
}
