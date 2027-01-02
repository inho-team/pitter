import AppKit
import Carbon.HIToolbox
@preconcurrency import ScreenCaptureKit

typealias Object = [String: Any]

func locked() -> Bool {
  guard let session = CGSessionCopyCurrentDictionary() as? Object,
        session[kCGSessionOnConsoleKey] as? Bool == true,
        session[kCGSessionLoginDoneKey] as? Bool == true else { return true }
  return session["CGSSessionScreenIsLocked"] as? Bool == true
}

func allowed() -> Bool { AXIsProcessTrusted() && !locked() }

func confirmed() -> Bool {
  FileHandle.standardOutput.write(Data("ready\n".utf8))
  return readLine() == "go" && allowed() && !IsSecureEventInputEnabled()
}

func appInfo(_ app: NSRunningApplication) -> Object? {
  guard let id = app.bundleIdentifier, app.activationPolicy == .regular, !app.isTerminated else { return nil }
  return ["id": id, "name": app.localizedName ?? id, "pid": Int(app.processIdentifier)]
}

func attr(_ element: AXUIElement, _ key: String) -> AnyObject? {
  var result: CFTypeRef?
  guard AXUIElementCopyAttributeValue(element, key as CFString, &result) == .success else { return nil }
  return result
}

func owned(_ element: AXUIElement, _ pid: pid_t) -> Bool {
  var owner: pid_t = 0
  return AXUIElementGetPid(element, &owner) == .success && owner == pid
}

struct Window {
  let node: AXUIElement
  let title: String
  let size: CGSize
  let record: Object

  let identity: WindowIdentity

  init(_ node: AXUIElement, _ identity: WindowIdentity) {
    self.node = node
    self.identity = identity
    title = attr(node, kAXTitleAttribute) as? String ?? ""
    size = identity.frame.size
    record = ["id": identity.id, "title": title, "width": size.width, "height": size.height,
              "main": attr(node, kAXMainAttribute) as? Bool ?? false,
              "minimized": attr(node, kAXMinimizedAttribute) as? Bool ?? false]
  }

  func screenshot(_ pid: pid_t) async throws -> Object? {
    guard CGPreflightScreenCaptureAccess(), size.width > 0, size.height > 0 else { return nil }
    let content = try await SCShareableContent.excludingDesktopWindows(true, onScreenWindowsOnly: true)
    let matches = content.windows.filter {
      $0.owningApplication?.processID == pid && $0.windowID == identity.id && $0.frame == identity.frame
    }
    guard matches.count == 1, let window = matches.first, allowed() else { return nil }
    let config = SCStreamConfiguration()
    let scale = min(1, 1568 / max(size.width, size.height))
    config.width = Int(size.width * scale)
    config.height = Int(size.height * scale)
    config.showsCursor = false
    config.ignoreShadowsSingleWindow = true
    let image = try await SCScreenshotManager.captureImage(
      contentFilter: SCContentFilter(desktopIndependentWindow: window), configuration: config)
    guard let data = NSBitmapImageRep(cgImage: image).representation(using: .jpeg, properties: [.compressionFactor: 0.8])
    else { return nil }
    return ["jpeg": data.base64EncodedString(), "width": image.width, "height": image.height, "scale": scale]
  }
}

struct Tree {
  let pid: pid_t
  var nodes: [AXUIElement] = []
  var labels: [String] = []
  var lines: [String] = []
  var disabled: [Int] = []
  var partial = false

  mutating func visit(_ node: AXUIElement, depth: Int = 0) {
    guard depth < 48, nodes.count < 1000, owned(node, pid) else { partial = true; return }
    let index = nodes.count
    let secure = attr(node, kAXSubroleAttribute) as? String == kAXSecureTextFieldSubrole
    let keys = secure ? [kAXRoleAttribute] : [kAXRoleAttribute, kAXTitleAttribute, kAXDescriptionAttribute, kAXValueAttribute]
    let label = keys.compactMap { attr(node, $0) as? String }.joined(separator: " ")
      .prefix(1000).split(whereSeparator: { $0.isWhitespace }).joined(separator: " ")
    labels.append(label)
    lines.append(String(repeating: "\t", count: depth) + "\(index) \(label)")
    nodes.append(node)
    if secure || attr(node, kAXEnabledAttribute) as? Bool == false { disabled.append(index) }
    if secure { return }
    for child in attr(node, kAXChildrenAttribute) as? [AXUIElement] ?? [] {
      if nodes.count >= 1000 { partial = true; break }
      visit(child, depth: depth + 1)
    }
  }

  func element(_ index: Int?, expected: String?) -> AXUIElement? {
    guard let index, nodes.indices.contains(index), labels[index] == expected,
          !disabled.contains(index) else { return nil }
    return nodes[index]
  }
}

@main
struct Control {
  @MainActor static func handle(_ q: Object) async throws -> Any? {
    let workspace = NSWorkspace.shared
    let op = q["op"] as? String
    if op == "info" {
      var missing: [String] = []
      if !AXIsProcessTrusted() { missing.append("accessibility") }
      if !CGPreflightScreenCaptureAccess() { missing.append("screenshots") }
      return ["platform": "darwin", "locked": locked(), "missing": missing] as Object
    }
    if op == "apps" { return locked() ? nil : workspace.runningApplications.compactMap(appInfo) }
    guard allowed(), let bundle = q["bundle"] as? String, let app = q["app"] as? String else { return nil }
    if op == "launch" {
      guard bundle == app, let url = workspace.urlForApplication(withBundleIdentifier: bundle),
            Bundle(url: url)?.bundleIdentifier == bundle, confirmed() else { return nil }
      let options = NSWorkspace.OpenConfiguration()
      options.activates = false
      let launched = try await workspace.openApplication(at: url, configuration: options)
      guard let info = appInfo(launched) else { exit(1) }
      return ["app": info, "launched": true, "front": launched.isActive] as Object
    }
    guard app.hasPrefix("pid:"), let pid = pid_t(app.dropFirst(4)),
          let running = NSRunningApplication(processIdentifier: pid), running.bundleIdentifier == bundle,
          let info = appInfo(running) else { return nil }
    let root = AXUIElementCreateApplication(pid)
    let windows = windowsOf(root, pid)
    if op == "windows" { return ["app": info, "windows": windows.map(\.record)] as Object }
    let window: Window
    if let id = q["window"] as? CGWindowID {
      guard let match = windows.first(where: { $0.identity.id == id }) else { return nil }
      window = match
    } else {
      guard q["window"] == nil, op != "act",
            let main = windows.first(where: { $0.record["main"] as? Bool == true }) ?? windows.first
      else { return nil }
      window = main
    }
    var tree = Tree(pid: pid)
    tree.visit(window.node)
    let wasActive = running.isActive
    var verified = false
    if op == "act" {
      let before = tree.lines
      guard let action = try? JSONDecoder().decode(Input.self, from: JSONSerialization.data(withJSONObject: q)),
            !running.isTerminated else { return nil }
      let target = InputTarget(app: running, root: root, window: window, tree: tree)
      do {
        guard try await target.perform(action) else { return nil }
      } catch InputFailure.layoutStale {
        return ["refused": true, "layoutStale": true] as Object
      }
      tree = Tree(pid: pid)
      tree.visit(window.node)
      if let number = action.action.element, tree.nodes.indices.contains(number),
         action.action.kind == .set, let text = action.action.text {
        verified = attr(tree.nodes[number], kAXValueAttribute) as? String == text
      } else {
        verified = tree.lines != before
      }
    } else if let selected = q["element"] as? Int {
      guard tree.nodes.indices.contains(selected) else { return nil }
      let prefix = tree.lines[selected].prefix(while: { $0 == "\t" }).count
      tree.lines = [tree.lines[selected]] + tree.lines.dropFirst(selected + 1).prefix {
        $0.prefix(while: { $0 == "\t" }).count > prefix
      }
    }
    var state: Object = ["app": info, "window": window.record, "treeText": tree.lines.joined(separator: "\n"),
                         "partial": tree.partial, "disabled": tree.disabled, "shot": NSNull()]
    // Taken before the capture. A change in between makes the capture stale, never the other way around.
    if op == "read" { state["layout"] = tree.layout(window) }
    if op == "read", q["shot"] as? Bool == true {
      if let image = try? await window.screenshot(pid) { state["shot"] = image }
      else { state["shotFailed"] = "Window capture unavailable." }
    }
    guard allowed(), !running.isTerminated else { exit(1) }
    if op == "act" { return ["state": state, "front": !wasActive && running.isActive, "verified": verified] as Object }
    return state
  }

  static func main() async {
    do { try await run() } catch { exit(1) }
  }

  static func run() async throws {
    guard let data = readLine()?.data(using: .utf8) else { exit(1) }
    guard let request = try JSONSerialization.jsonObject(with: data) as? Object else { exit(1) }
    let result = try await handle(request) ?? ["refused": true]
    FileHandle.standardOutput.write(try JSONSerialization.data(withJSONObject: result))
  }
}
