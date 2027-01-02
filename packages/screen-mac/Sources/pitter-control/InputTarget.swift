import AppKit
import Carbon.HIToolbox

enum InputFailure: Error { case uncertain, layoutStale }

struct InputTarget {
  let app: NSRunningApplication
  let root: AXUIElement
  let window: Window
  let tree: Tree

  func belongs(_ node: AXUIElement) -> Bool {
    guard owned(node, tree.pid), attr(node, kAXEnabledAttribute) as? Bool != false,
          attr(node, kAXSubroleAttribute) as? String != kAXSecureTextFieldSubrole else { return false }
    if CFEqual(node, window.node) { return true }
    guard let owner = attr(node, kAXWindowAttribute) else { return false }
    return CFEqual(owner, window.node)
  }

  func focused() -> AXUIElement? {
    guard let value = attr(root, kAXFocusedUIElementAttribute),
          CFGetTypeID(value) == AXUIElementGetTypeID() else { return nil }
    let node = value as! AXUIElement
    return belongs(node) ? node : nil
  }

  func active() -> Bool {
    guard app.isActive, let current = attr(root, kAXFocusedWindowAttribute) else { return false }
    return CFEqual(current, window.node)
  }

  func valid() -> Bool {
    guard !app.isTerminated, allowed(), !IsSecureEventInputEnabled(),
          let current = windowsOf(root, tree.pid).first(where: { $0.identity.id == window.identity.id })
    else { return false }
    return CFEqual(current.node, window.node) && current.identity.frame == window.identity.frame
  }

  func hit(_ point: CGPoint) -> Bool {
    var node: AXUIElement?
    guard window.identity.frame.contains(point),
          AXUIElementCopyElementAtPosition(AXUIElementCreateSystemWide(), Float(point.x), Float(point.y), &node)
            == .success, let node else { return false }
    return belongs(node)
  }

  func point(_ at: Input.Point?, _ index: Int?, _ expected: String?) -> CGPoint? {
    if let at { return at.resolve(in: window.identity.frame) }
    guard let node = tree.element(index, expected: expected), belongs(node), let frame = frameOf(node)
    else { return nil }
    let point = CGPoint(x: frame.midX, y: frame.midY)
    return window.identity.frame.contains(point) ? point : nil
  }

  @MainActor func perform(_ request: Input) async throws -> Bool {
    let a = request.action
    let front = request.front == true
    let element = tree.element(a.element, expected: request.expected)
    if a.element != nil && element == nil { return false }
    let press = a.kind == .click && a.button == nil && a.count == nil && a.with == nil && element != nil
    let ax = press || a.kind == .action || a.kind == .set || (a.kind == .type && element != nil)
    guard front || ax, valid() else { return false }
    // A place on the screen is only good for the layout it was chosen from. Check before the window comes to the front.
    if request.usesPoint && tree.layout(window) != request.expectedLayout { throw InputFailure.layoutStale }
    if front && !active() {
      guard valid(), confirmed(), app.activate(),
            valid(), confirmed(), AXUIElementPerformAction(window.node, kAXRaiseAction as CFString) == .success
      else { return false }
      for _ in 0..<20 where !active() { try await Task.sleep(for: .milliseconds(25)) }
    }
    guard valid(), !front || active() else { return false }
    if ax || a.kind == .type || a.kind == .paste {
      guard let node = element ?? focused(), valid(), belongs(node), confirmed(), belongs(node),
            !front || active(), element != nil || focused().map({ CFEqual($0, node) }) == true
      else { return false }
      let result: AXError
      switch a.kind {
      case .click: result = AXUIElementPerformAction(node, kAXPressAction as CFString)
      case .action:
        guard let name = a.name, front || name != kAXRaiseAction else { return false }
        result = AXUIElementPerformAction(node, name as CFString)
      case .set, .type, .paste:
        guard let text = a.text else { return false }
        let key = a.kind == .set ? kAXValueAttribute : kAXSelectedTextAttribute
        result = AXUIElementSetAttributeValue(node, key as CFString, text as CFString)
      default: return false
      }
      guard result == .success else { throw InputFailure.uncertain }
      return true
    }
    guard let events = InputEvents(request, window: window.identity, resolve: point),
          events.points.allSatisfy(hit) else { return false }
    if request.usesPoint {
      var now = Tree(pid: tree.pid)
      now.visit(window.node)
      guard now.layout(window) == request.expectedLayout else { throw InputFailure.layoutStale }
    }
    let focus = focused()
    return try events.send(check: { position in
      guard valid(), active(), CGPreflightPostEventAccess(), confirmed(), active(), !app.isTerminated
      else { return false }
      if let position { return hit(position) }
      guard let focus, let current = focused() else { return false }
      return CFEqual(focus, current)
    }, post: { event in event.postToPid(tree.pid) })
  }
}
