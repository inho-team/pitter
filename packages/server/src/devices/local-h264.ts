// scrcpy sends dimensions only once. Read subsequent rotations from the
// Annex-B sequence parameter set (H.264 §7.3.2.1, progressive 4:2:0).
export function pictureSize(config: Buffer) {
  const start = config.indexOf(Buffer.from([0, 0, 1]))
  if (start < 0 || (config[start + 3]! & 31) !== 7) return
  const bytes = config
    .subarray(start + 4, start + 260)
    .filter((value, i, data) => !(value === 3 && data[i - 1] === 0 && data[i - 2] === 0))
  let offset = 24 // profile, constraint flags and level
  const bit = () => {
    if (offset >= bytes.length * 8) throw new RangeError()
    const pos = offset++
    return (bytes[pos >> 3]! >> (7 - (pos & 7))) & 1
  }
  const ue = () => {
    let zeros = 0
    while (!bit()) if (++zeros > 20) throw new RangeError()
    let value = 1
    for (let i = 0; i < zeros; i++) value = value * 2 + bit()
    return value - 1
  }
  try {
    ue() // sequence id
    if (![66, 77, 88].includes(bytes[0]!)) {
      if (ue() !== 1) return
      ue()
      ue()
      bit()
      if (bit()) return // custom scaling matrices
    }
    ue() // log2_max_frame_num_minus4
    const order = ue()
    if (order === 0) ue()
    else if (order !== 2) return
    ue() // reference frames
    bit()
    let width = (ue() + 1) * 16
    let height = (ue() + 1) * 16
    if (!bit()) return
    bit()
    if (bit()) {
      width -= 2 * (ue() + ue())
      height -= 2 * (ue() + ue())
    }
    if (width > 0 && width <= 65535 && height > 0 && height <= 65535) return { width, height }
  } catch {
    // A truncated or unsupported config does not replace the last valid size.
  }
}
