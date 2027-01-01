use serde::Deserialize;
use tiny_skia::Pixmap;

#[derive(Debug, Clone, Copy, PartialEq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Direction {
    Left,
    Right,
    Up,
    Down,
    In,
    Out,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Whip {
    pub dir: Direction,
    pub blur: f32,
}

// Sample a strip of two adjacent scenes. The seam crosses the viewport once.
fn tap(a: &Pixmap, b: &Pixmap, dir: Direction, u: f32, mut x: f32, mut y: f32) -> [u8; 4] {
    let (w, h) = (a.width() as f32, a.height() as f32);
    let incoming = match dir {
        Direction::Left => {
            x += u * w;
            x >= w
        }
        Direction::Right => {
            x -= u * w;
            x < 0.
        }
        Direction::Up => {
            y += u * h;
            y >= h
        }
        Direction::Down => {
            y -= u * h;
            y < 0.
        }
        Direction::In | Direction::Out => {
            let zoom = |src: &Pixmap, progress: f32| {
                let s = 1. + progress * 0.85;
                sample(
                    src,
                    (x - w * 0.5) / s + w * 0.5,
                    (y - h * 0.5) / s + h * 0.5,
                )
            };
            let (p, q) = if dir == Direction::In {
                (u, 0.)
            } else {
                (0., 1. - u)
            };
            let first = zoom(a, p);
            let second = zoom(b, q);
            return std::array::from_fn(|i| {
                (first[i] as f32 * (1. - u) + second[i] as f32 * u).round() as u8
            });
        }
    };
    sample(
        if incoming { b } else { a },
        x.rem_euclid(w),
        y.rem_euclid(h),
    )
}

fn sample(pm: &Pixmap, x: f32, y: f32) -> [u8; 4] {
    let x = (x as usize).min(pm.width() as usize - 1);
    let y = (y as usize).min(pm.height() as usize - 1);
    let i = (y * pm.width() as usize + x) * 4;
    std::array::from_fn(|c| pm.data()[i + c])
}

pub(crate) fn draw(out: &mut Pixmap, a: &Pixmap, b: &Pixmap, whip: Whip, u: f32) {
    let p = crate::effects::ease(u);
    let width = out.width() as usize;
    let radius = 0.6 * whip.blur * p * (1. - p);
    const N: usize = 8;
    let phases: [f32; N] =
        std::array::from_fn(|j| p + radius * ((2 * j + 1) as f32 / N as f32 - 1.));
    for (i, pixel) in out.data_mut().chunks_exact_mut(4).enumerate() {
        let (x, y) = ((i % width) as f32 + 0.5, (i / width) as f32 + 0.5);
        let mut sum = [0u16; 4];
        for phase in phases {
            for (s, v) in sum.iter_mut().zip(tap(a, b, whip.dir, phase, x, y)) {
                *s += u16::from(v);
            }
        }
        for (dst, s) in pixel.iter_mut().zip(sum) {
            *dst = ((s + N as u16 / 2) / N as u16) as u8;
        }
    }
}

#[test]
fn whip_exposure_is_deterministic_and_spreads_edges() {
    let mut a = Pixmap::new(80, 60).unwrap();
    let mut b = a.clone();
    for (i, p) in a.data_mut().chunks_exact_mut(4).enumerate() {
        let value = if (i % 80 + i / 80) % 4 < 2 { 255 } else { 0 };
        p.copy_from_slice(&[value, 0, 0, 255]);
    }
    b.data_mut().copy_from_slice(a.data());
    for dir in [
        Direction::Left,
        Direction::Right,
        Direction::Up,
        Direction::Down,
        Direction::In,
        Direction::Out,
    ] {
        let render = |blur| {
            let mut pm = a.clone();
            draw(&mut pm, &a, &b, Whip { dir, blur }, 0.5);
            pm
        };
        let sharp = render(0.);
        let blurred = render(0.6);
        assert_ne!(sharp.data(), blurred.data());
        assert!(
            blurred
                .data()
                .chunks_exact(4)
                .any(|p| p[0] > 0 && p[0] < 255)
        );
        assert_eq!(blurred.data(), render(0.6).data());
    }
}
