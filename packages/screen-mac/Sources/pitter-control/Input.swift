import AppKit
#if SWIFT_PACKAGE
import KrillScreenCore
#endif

struct Input: Decodable {
  let action: Action
  let expected, expectedEnd, expectedLayout: String?
  let front: Bool?

  struct Point: Decodable {
    let x, y: CGFloat

    func resolve(in frame: CGRect) -> CGPoint? {
      let p = CGPoint(x: x + frame.minX, y: y + frame.minY)
      return frame.contains(p) ? p : nil
    }
  }

  struct Action: Decodable {
    enum Kind: String, Decodable { case click, action, set, type, paste, key, scroll, drag }
    enum Button: String, Decodable { case right, middle }
    let kind: Kind
    let element, from, count: Int?
    let at, fromAt, toAt: Point?
    let name, text, key, with: String?
    let button: Button?
    let pages: Double?
    let to: Destination?
  }

  enum Destination: Decodable {
    enum Direction: String, Decodable { case up, down, left, right }
    case element(Int), direction(Direction)
    init(from decoder: Decoder) throws {
      let value = try decoder.singleValueContainer()
      if let i = try? value.decode(Int.self) { self = .element(i) }
      else { self = .direction(try value.decode(Direction.self)) }
    }
  }
}

struct Shortcut {
  let key: CGKeyCode
  let flags: CGEventFlags

  static func modifiers(_ parts: [String]) -> CGEventFlags? {
    var flags: CGEventFlags = []
    for part in parts {
      switch part.lowercased() {
      case "cmdorctrl", "cmd", "command", "meta": flags.insert(.maskCommand)
      case "ctrl", "control": flags.insert(.maskControl)
      case "alt", "option": flags.insert(.maskAlternate)
      case "shift": flags.insert(.maskShift)
      default: return nil
      }
    }
    return flags
  }

  init?(_ spec: String) {
    var parts = spec.lowercased().components(separatedBy: "+")
    guard let name = parts.popLast(), var flags = Self.modifiers(parts) else { return nil }
    let names = ["Enter", "Tab", "Escape", "Space", "Backspace", "Delete", "Home", "End", "PageUp", "PageDown"]
    let aliases = ["return": "Enter", "left": "ArrowLeft", "right": "ArrowRight", "down": "ArrowDown",
                   "up": "ArrowUp", "-": "Minus", "=": "Equal", "[": "BracketLeft", "]": "BracketRight",
                   ";": "Semicolon", "'": "Quote", ",": "Comma", ".": "Period", "/": "Slash",
                   "\\": "Backslash", "`": "Backquote"]
    let physical = (name.first?.isNumber == true ? "Digit" : "Key") + name.uppercased()
    let code = aliases[name] ?? names.first { $0.lowercased() == name } ?? physical
    guard let key = Keys.virtualKey(code) else { return nil }
    if flags.contains(.maskCommand) && ["KeyQ", "Tab", "Escape", "Space", "Backquote"].contains(code) { return nil }
    if (123...126).contains(key) { flags.formUnion([.maskNumericPad, .maskSecondaryFn]) }
    self.key = key
    self.flags = flags
  }
}
