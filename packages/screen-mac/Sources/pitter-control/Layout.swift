import CryptoKit
import Foundation

/// A fingerprint of where everything in a window is.
///
/// The Windows helper builds the same bytes in `packages/control-windows/src/layout.rs`. Every field is the length of its
/// UTF-8 text (32 bits, big endian) followed by the text. The fields are the version, the window number, the window
/// rectangle, and then the label and rectangle of each element in the order it was read. A rectangle is `x,y,width,height`
/// in whole points, or `-` when the element has none.
enum Layout {
  static func digest(window: Int, frame: CGRect, rows: [(label: String, frame: CGRect?)]) -> String {
    var bytes = Data()
    func add(_ text: String) {
      let utf8 = Data(text.utf8)
      withUnsafeBytes(of: UInt32(utf8.count).bigEndian) { bytes.append(contentsOf: $0) }
      bytes.append(utf8)
    }
    add("pitter-layout-1")
    add(String(window))
    add(text(frame))
    for row in rows {
      add(row.label)
      add(text(row.frame))
    }
    return SHA256.hash(data: bytes).map { String(format: "%02x", $0) }.joined()
  }

  private static func text(_ frame: CGRect?) -> String {
    guard let frame else { return "-" }
    let values = [frame.minX, frame.minY, frame.width, frame.height]
    guard values.allSatisfy({ $0.isFinite && abs($0) < 1_000_000_000 }) else { return "-" }
    return values.map { String(Int($0.rounded())) }.joined(separator: ",")
  }
}

extension Tree {
  func layout(_ window: Window) -> String {
    Layout.digest(window: Int(window.identity.id), frame: window.identity.frame,
                  rows: zip(labels, nodes).map { label, node in (label: label, frame: frameOf(node)) })
  }
}

extension Input {
  /// The action goes to a place on the screen that was chosen from an earlier read.
  var usesPoint: Bool { action.at != nil || action.fromAt != nil || action.toAt != nil }
}
