//! North-up, co-registered terrain and imagery in the scene's XY plane.
use crate::{
    config::{Config, Part},
    mesh::{Mesh, Vertex},
    texture::{Image, Maps},
};
use glam::Vec3;
use serde::Deserialize;
use std::{
    io::{Cursor, Read},
    path::Path,
};
use tiff::decoder::{Decoder, DecodingResult, Limits};

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Settings {
    size_mm: [f32; 3],
    texture: String,
    texture_rights: String,
    resolution: Option<usize>,
}

fn read(base: &Path, name: &str) -> Result<Vec<u8>, String> {
    let root = base.canonicalize().map_err(|e| e.to_string())?;
    let path = root.join(name).canonicalize().map_err(|e| e.to_string())?;
    if !path.starts_with(root) || !path.is_file() {
        return Err("choose a terrain asset inside the episode folder".into());
    }
    const MAX: u64 = 64 * 1024 * 1024;
    let mut data = Vec::new();
    std::fs::File::open(path)
        .and_then(|f| f.take(MAX + 1).read_to_end(&mut data))
        .map_err(|e| e.to_string())?;
    if data.len() as u64 > MAX {
        return Err("terrain file exceeds 64 MiB".into());
    }
    Ok(data)
}

fn dimensions((w, h): (u32, u32)) -> Result<(usize, usize), String> {
    if w.min(h) < 2 || w.max(h) > 4096 {
        return Err("terrain raster sides must be 2 to 4096 pixels".into());
    }
    Ok((w as usize, h as usize))
}

fn heights(data: &[u8]) -> Result<(usize, usize, Vec<f32>), String> {
    let fmt = image::guess_format(data).map_err(|e| e.to_string())?;
    let bad = "use a 16-bit grayscale PNG or a single-band 16-bit or float32 GeoTIFF";
    if fmt == image::ImageFormat::Png {
        let reader = || image::ImageReader::with_format(Cursor::new(data), fmt);
        let (w, h) = dimensions(reader().into_dimensions().map_err(|e| e.to_string())?)?;
        let image::DynamicImage::ImageLuma16(img) = reader().decode().map_err(|e| e.to_string())?
        else {
            return Err(bad.into());
        };
        return Ok((w, h, img.into_raw().into_iter().map(f32::from).collect()));
    }
    if fmt != image::ImageFormat::Tiff {
        return Err(bad.into());
    }
    let mut limits = Limits::default();
    limits.decoding_buffer_size = 64 << 20;
    limits.intermediate_buffer_size = 64 << 20;
    let mut d = Decoder::new(Cursor::new(data))
        .map_err(|e| e.to_string())?
        .with_limits(limits);
    let (w, h) = dimensions(d.dimensions().map_err(|e| e.to_string())?)?;
    if !matches!(d.colortype(), Ok(tiff::ColorType::Gray(16 | 32))) {
        return Err(bad.into());
    }
    let samples = match d.read_image().map_err(|e| e.to_string())? {
        DecodingResult::U16(v) => v.into_iter().map(f32::from).collect(),
        DecodingResult::I16(v) => v.into_iter().map(f32::from).collect(),
        DecodingResult::F32(v) => v,
        _ => return Err(bad.into()),
    };
    if samples.len() != w * h || samples.iter().any(|v| !v.is_finite()) {
        return Err("invalid elevation samples".into());
    }
    Ok((w, h, samples))
}

fn register(bytes: Vec<u8>, maps: &mut Vec<Maps>) -> Result<u32, String> {
    let fmt = image::guess_format(&bytes).map_err(|e| e.to_string())?;
    if !matches!(fmt, image::ImageFormat::Png | image::ImageFormat::Jpeg) {
        return Err("use a PNG or JPEG terrain texture".into());
    }
    let size = image::ImageReader::with_format(Cursor::new(&bytes), fmt)
        .into_dimensions()
        .map_err(|e| e.to_string())?;
    dimensions(size)?;
    let pixels: u64 = maps
        .iter()
        .flat_map(|m| m.images.iter().flatten())
        .map(|i| u64::from(i.size.0) * u64::from(i.size.1))
        .sum();
    if pixels + u64::from(size.0) * u64::from(size.1) > 100_000_000 || maps.len() > 256 {
        return Err("the scene exceeds the texture size limit".into());
    }
    let stored = maps
        .iter()
        .flat_map(|m| m.images.iter().flatten())
        .map(|i| i.bytes.len())
        .sum::<usize>();
    if stored + bytes.len() > 256 << 20 {
        return Err("terrain textures exceed 256 MiB".into());
    }
    let index = maps.len() as u32;
    let image = Image {
        bytes,
        size,
        wrap: [0; 2],
        nearest: false,
    };
    maps.push(Maps {
        images: [Some(image), None, None],
        strength: 0.,
    });
    Ok(index)
}

pub struct Grid {
    cols: usize,
    rows: usize,
    heights: Vec<f32>,
}

impl Settings {
    pub fn check(&self) -> Result<(), String> {
        if self.size_mm.iter().any(|v| !(0.001..=1e6).contains(v))
            || !(2..=512).contains(&self.resolution.unwrap_or(256))
        {
            return Err("use positive terrain dimensions and resolution 2 to 512".into());
        }
        if self.texture_rights.trim().is_empty() || self.texture.trim().is_empty() {
            return Err("provide the terrain image and its rights".into());
        }
        Ok(())
    }

    pub fn append(
        &self,
        base: &Path,
        p: &Part,
        part: u32,
        out: &mut Vec<Vertex>,
        maps: &mut Vec<Maps>,
    ) -> Result<Grid, String> {
        let (w, h, data) = heights(&read(base, &p.file)?)?;
        let limit = self.resolution.unwrap_or(256);
        let (cols, rows) = (w.min(limit), h.min(limit));
        let count = (cols - 1) * (rows - 1) * 6;
        if count + out.len() > 3_000_000 {
            return Err("more than 1 million triangles in total".into());
        }
        let map = register(read(base, &self.texture)?, maps)?;
        let low = data.iter().copied().fold(f32::INFINITY, f32::min);
        let high = data.iter().copied().fold(f32::NEG_INFINITY, f32::max);
        let [width, depth, relief] = self.size_mm;
        let mut grid = Grid {
            cols,
            rows,
            heights: Vec::with_capacity(cols * rows),
        };
        let color = p
            .color
            .as_deref()
            .map(crate::config::rgb)
            .transpose()?
            .unwrap_or([1.; 3]);
        let mut verts = Vec::with_capacity(cols * rows);
        for row in 0..rows {
            for col in 0..cols {
                let u = col as f32 / (cols - 1) as f32;
                let v = row as f32 / (rows - 1) as f32;
                let sample = data[(v * (h - 1) as f32).round() as usize * w
                    + (u * (w - 1) as f32).round() as usize];
                let height = if high > low {
                    ((sample as f64 - low as f64) / (high as f64 - low as f64)) as f32 * relief
                } else {
                    0.
                };
                grid.heights.push(height);
                verts.push(Vertex {
                    pos: [(u - 0.5) * width, (0.5 - v) * depth, height],
                    normal: [0.; 3],
                    color,
                    material: [p.metallic.unwrap_or(0.), p.roughness.unwrap_or(0.9)],
                    uv: [u, v],
                    map,
                    part,
                });
            }
        }
        let cells = (0..rows - 1).flat_map(|y| (0..cols - 1).map(move |x| y * cols + x));
        for i in cells.clone() {
            for [a, b, c] in [[i, i + cols, i + 1], [i + 1, i + cols, i + cols + 1]] {
                let pos = |k: usize| Vec3::from(verts[k].pos);
                let n = (pos(b) - pos(a)).cross(pos(c) - pos(a));
                for j in [a, b, c] {
                    verts[j].normal = (Vec3::from(verts[j].normal) + n).into();
                }
            }
        }
        for v in &mut verts {
            v.normal = Vec3::from(v.normal).normalize().into();
        }
        out.reserve(count);
        for i in cells {
            out.extend([i, i + cols, i + 1, i + 1, i + cols, i + cols + 1].map(|j| verts[j]));
        }
        Ok(grid)
    }
}

impl Grid {
    fn sample_height(&self, u: f32, v: f32) -> Result<f32, String> {
        if !(0.0..=1.).contains(&u) || !(0.0..=1.).contains(&v) {
            return Err("prop lies outside terrain".into());
        }
        let x = u * (self.cols - 1) as f32;
        let y = v * (self.rows - 1) as f32;
        let col = (x as usize).min(self.cols - 2);
        let row = (y as usize).min(self.rows - 2);
        let (a, b) = (x - col as f32, y - row as f32);
        let i = row * self.cols + col;
        let [nw, ne, sw, se] =
            [i, i + 1, i + self.cols, i + self.cols + 1].map(|j| self.heights[j]);
        // The mesh diagonal runs from NE to SW. Bilinear interpolation would float above a saddle.
        Ok(if a + b <= 1. {
            nw * (1. - a - b) + ne * a + sw * b
        } else {
            se * (a + b - 1.) + ne * (1. - b) + sw * (1. - a)
        })
    }
}

pub fn place(cfg: &mut Config, mesh: &Mesh) -> Result<(), String> {
    for (i, grid) in &mesh.terrains {
        let ground = &cfg.parts[*i];
        let Some(id) = ground.id.clone() else {
            continue;
        };
        let [x, y, z] = ground.at;
        let [width, depth, _] = ground
            .terrain
            .as_ref()
            .ok_or("missing terrain settings")?
            .size_mm;
        for (index, prop) in cfg
            .parts
            .iter_mut()
            .enumerate()
            .filter(|(_, p)| p.snap_to.as_ref() == Some(&id))
        {
            let h = grid.sample_height(
                0.5 + (prop.at[0] - x) / width,
                0.5 - (prop.at[1] - y) / depth,
            )?;
            let piece = mesh
                .pieces
                .iter()
                .find(|p| p.part as usize == index)
                .ok_or("missing prop mesh")?;
            let bottom = mesh[piece.range.clone()]
                .iter()
                .map(|v| v.pos[2])
                .fold(f32::INFINITY, f32::min);
            prop.at[2] += z + h - bottom;
        }
    }
    Ok(())
}
