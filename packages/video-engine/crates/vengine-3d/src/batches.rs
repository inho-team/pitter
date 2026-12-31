use crate::mesh::Vertex;
use glam::Vec3;
use std::ops::Range;
pub struct Batch {
    pub vertices: Range<u32>,
    pub instances: Range<u32>,
    /// The first part and its node index. A part with stages or transparency is not batched with other parts.
    pub part: u32,
    pub node: usize,
    /// Center of the shape in part coordinates
    pub center: Vec3,
}

// Parts with the same shape and material share one vertex range in the shadow and color passes.
// alone tells whether the part must be drawn separately.
pub fn pack(
    mesh: &crate::mesh::Mesh,
    alone: impl Fn(u32) -> bool,
) -> (Vec<Vertex>, Vec<u32>, Vec<Batch>) {
    let mut packed: Vec<Vertex> = Vec::new();
    let mut groups: Vec<(Range<u32>, Vec<u32>, usize)> = Vec::new();
    for piece in &mesh.pieces {
        let part = &mesh[piece.range.clone()];
        if let Some((_, ids, _)) = groups.iter_mut().find(|(r, ids, _)| {
            !alone(piece.part)
                && !alone(ids[0])
                && !mesh.rigs.iter().any(|obj| {
                    obj.part == part[0].part || obj.part == packed[r.start as usize].part
                })
                && r.len() == part.len()
                && packed[r.start as usize..r.end as usize]
                    .iter()
                    .zip(part)
                    .all(|(a, b): (&Vertex, &Vertex)| {
                        a.map == b.map
                            && a.uv == b.uv
                            && a.pos == b.pos
                            && a.normal == b.normal
                            && a.color == b.color
                            && a.material == b.material
                    })
        }) {
            ids.push(part[0].part);
        } else {
            let start = packed.len() as u32;
            packed.extend_from_slice(part);
            groups.push((start..packed.len() as u32, vec![part[0].part], piece.node));
        }
    }
    let mut instances = Vec::new();
    let batches = groups
        .into_iter()
        .map(|(vertices, ids, node)| {
            let first = instances.len() as u32;
            let part = ids[0];
            let (lo, hi) = packed[vertices.start as usize..vertices.end as usize]
                .iter()
                .fold((Vec3::INFINITY, Vec3::NEG_INFINITY), |(lo, hi), v| {
                    (lo.min(v.pos.into()), hi.max(v.pos.into()))
                });
            instances.extend(ids);
            Batch {
                vertices,
                instances: first..instances.len() as u32,
                part,
                node,
                center: (lo + hi) * 0.5,
            }
        })
        .collect();
    (packed, instances, batches)
}

#[repr(C)]
#[derive(Clone, Copy, Debug, PartialEq, bytemuck::Pod, bytemuck::Zeroable)]
pub struct Instance {
    pub part: u32,
    pub position: [f32; 3],
    pub rotation: [f32; 4],
    pub scale: [f32; 3],
    pub color: [f32; 4],
}
impl Instance {
    pub fn new(p: Vec3, q: glam::Quat, s: Vec3, color: [f32; 4]) -> Self {
        Self {
            part: 128,
            position: p.to_array(),
            rotation: q.to_array(),
            scale: s.to_array(),
            color,
        }
    }
    pub fn model(part: u32) -> Self {
        Self {
            part,
            ..Self::new(Vec3::ZERO, glam::Quat::IDENTITY, Vec3::ONE, [1.; 4])
        }
    }
}
/// All replay tracks share this centered unit mesh, independent of the GLB pose table.
pub fn marker(vertices: &mut Vec<Vertex>) {
    for (n, u) in [(Vec3::X, Vec3::Y), (Vec3::Y, Vec3::Z), (Vec3::Z, Vec3::X)] {
        for normal in [n, -n] {
            let v = normal.cross(u);
            for (a, b) in [
                (-1., -1.),
                (1., -1.),
                (1., 1.),
                (-1., -1.),
                (1., 1.),
                (-1., 1.),
            ] {
                vertices.push(Vertex {
                    pos: ((normal + u * a + v * b) * 0.5).to_array(),
                    normal: normal.to_array(),
                    color: [1.; 3],
                    material: [0., 0.7],
                    uv: [0.; 2],
                    map: 0,
                    part: 128,
                });
            }
        }
    }
}
