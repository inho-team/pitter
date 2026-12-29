import AppKit

struct WindowIdentity {
  let id: CGWindowID
  let frame: CGRect

  static func list(_ pid: pid_t) -> [Self] {
    let rows = CGWindowListCopyWindowInfo(.optionAll, kCGNullWindowID) as? [Object] ?? []
    return rows.compactMap { row in
      guard row[kCGWindowOwnerPID as String] as? pid_t == pid,
            let id = row[kCGWindowNumber as String] as? CGWindowID, id != 0,
            let bounds = row[kCGWindowBounds as String] as? NSDictionary,
            let frame = CGRect(dictionaryRepresentation: bounds), !frame.isEmpty else { return nil }
      return Self(id: id, frame: frame)
    }
  }

  // AX exposes no public window number. Require a one-to-one match in both snapshots.
  func index(in frames: [CGRect?], candidates: [Self]) -> Int? {
    guard candidates.filter({ $0.frame == frame }).count == 1,
          let i = frames.firstIndex(of: frame), frames.lastIndex(of: frame) == i else { return nil }
    return i
  }
}

func frameOf(_ node: AXUIElement) -> CGRect? {
  var point = CGPoint.zero
  var size = CGSize.zero
  guard let origin = attr(node, kAXPositionAttribute), CFGetTypeID(origin) == AXValueGetTypeID(),
        AXValueGetValue(origin as! AXValue, .cgPoint, &point),
        let dimensions = attr(node, kAXSizeAttribute), CFGetTypeID(dimensions) == AXValueGetTypeID(),
        AXValueGetValue(dimensions as! AXValue, .cgSize, &size),
        size.width > 0, size.height > 0 else { return nil }
  return CGRect(origin: point, size: size)
}

func windowsOf(_ root: AXUIElement, _ pid: pid_t) -> [Window] {
  let nodes = (attr(root, kAXWindowsAttribute) as? [AXUIElement] ?? []).filter { owned($0, pid) }
  let frames = nodes.map(frameOf)
  let candidates = WindowIdentity.list(pid)
  return candidates.compactMap { identity in
    guard let i = identity.index(in: frames, candidates: candidates) else { return nil }
    return Window(nodes[i], identity)
  }
}
