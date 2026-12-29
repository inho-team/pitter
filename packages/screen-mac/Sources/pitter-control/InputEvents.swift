import CoreGraphics
import Foundation

struct InputEvents {
  struct Step {
    let point: CGPoint?
    let event: CGEvent
    let release: CGEvent?
  }
  let dragging: Bool
  var steps: [Step] = []
  var points: [CGPoint] { steps.compactMap(\.point) }

  init?(_ request: Input, frame: CGRect, resolve: (Input.Point?, Int?, String?) -> CGPoint?) {
    let a = request.action
    dragging = a.kind == .drag
    switch a.kind {
    case .key:
      guard let spec = a.key, let key = Shortcut(spec),
            let down = CGEvent(keyboardEventSource: nil, virtualKey: key.key, keyDown: true),
            let up = CGEvent(keyboardEventSource: nil, virtualKey: key.key, keyDown: false) else { return nil }
      down.flags = key.flags
      up.flags = key.flags
      steps.append(Step(point: nil, event: down, release: up))
    case .drag:
      var end: Int?
      if case let .element(index) = a.to { end = index }
      guard let start = resolve(a.fromAt, a.from, request.expected),
            let finish = resolve(a.toAt, end, request.expectedEnd) else { return nil }
      for i in 0...16 {
        let p = CGPoint(x: start.x + (finish.x - start.x) * CGFloat(i) / 16,
                        y: start.y + (finish.y - start.y) * CGFloat(i) / 16)
        guard let step = Self.mouse(p, .left, [], 1, i == 0 ? .leftMouseDown : .leftMouseDragged, .leftMouseUp)
        else { return nil }
        steps.append(step)
      }
    case .click:
      guard let p = resolve(a.at, a.element, request.expected),
            let flags = Shortcut.modifiers(a.with?.components(separatedBy: "+") ?? []),
            (1...3).contains(a.count ?? 1) else { return nil }
      let button: CGMouseButton = a.button == .right ? .right : a.button == .middle ? .center : .left
      let down: CGEventType = button == .right ? .rightMouseDown : button == .center ? .otherMouseDown : .leftMouseDown
      let up: CGEventType = button == .right ? .rightMouseUp : button == .center ? .otherMouseUp : .leftMouseUp
      for count in 1...(a.count ?? 1) {
        guard let step = Self.mouse(p, button, flags, count, down, up) else { return nil }
        steps.append(step)
      }
    case .scroll:
      let pages = a.pages ?? 1
      guard let p = resolve(a.at, a.element, request.expected), case let .direction(direction) = a.to,
            pages > 0, pages <= 50 else { return nil }
      let horizontal = direction == .left || direction == .right
      let amount = Int32(clamping: Int(min(1_000_000, max(1, pages * (horizontal ? frame.width : frame.height)))))
      let delta = direction == .left || direction == .up ? amount : -amount
      guard let event = CGEvent(scrollWheelEvent2Source: nil, units: .pixel, wheelCount: 2,
                                wheel1: horizontal ? 0 : delta, wheel2: horizontal ? delta : 0, wheel3: 0)
      else { return nil }
      event.location = p
      event.flags = []
      steps.append(Step(point: p, event: event, release: nil))
    default: return nil
    }
  }

  private static func mouse(_ p: CGPoint, _ button: CGMouseButton, _ flags: CGEventFlags,
                            _ count: Int, _ down: CGEventType, _ up: CGEventType) -> Step? {
    guard let start = CGEvent(mouseEventSource: nil, mouseType: down, mouseCursorPosition: p, mouseButton: button),
          let end = CGEvent(mouseEventSource: nil, mouseType: up, mouseCursorPosition: p, mouseButton: button)
    else { return nil }
    for event in [start, end] {
      event.flags = flags
      event.setIntegerValueField(.mouseEventClickState, value: Int64(count))
    }
    return Step(point: p, event: start, release: end)
  }

  func send(check: (CGPoint?) -> Bool, post: (CGEvent) -> Void) throws -> Bool {
    var held: CGEvent?
    defer {
      if let held {
        held.timestamp = DispatchTime.now().uptimeNanoseconds
        post(held)
      }
    }
    for (i, step) in steps.enumerated() {
      if i > 0 { Thread.sleep(forTimeInterval: 0.01) }
      guard check(step.point) else {
        if i == 0 { return false }
        throw InputFailure.uncertain
      }
      step.event.timestamp = DispatchTime.now().uptimeNanoseconds
      post(step.event)
      if dragging {
        held = step.release
      } else if let release = step.release {
        release.timestamp = DispatchTime.now().uptimeNanoseconds
        post(release)
      }
    }
    return true
  }
}
