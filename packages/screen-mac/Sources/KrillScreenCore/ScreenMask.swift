import Foundation

public struct ScreenMask: Equatable, Decodable, Sendable {
  public let appId: String
  public let title: String?

  public func matches(_ bundle: String, _ name: String?) -> Bool {
    let key = appId.lowercased()
    let app = bundle.lowercased()
    if key.hasSuffix(".*") {
      guard app == String(key.dropLast(2)) || app.hasPrefix(key.dropLast()) else { return false }
    } else if app != key {
      return false
    }
    guard let title, let name, !name.isEmpty else { return true }
    return name.range(of: title, options: [.caseInsensitive, .literal]) != nil
  }
}

/// The allowlist and the per-frame title checks must describe the same window snapshot.
public struct ScreenSelection: Sendable {
  public struct Owner: Equatable, Sendable {
    let pid: Int32
    let bundle: String
  }

  public private(set) var owners: [UInt32: Owner] = [:]
  private var review: [UInt32: Owner] = [:]
  public var needsReview: Bool { !review.isEmpty }
  public let masked: Int

  public init<Window>(
    _ windows: [Window], masks: [ScreenMask],
    describe: (Window) -> (UInt32, Int32?, String?, String?)
  ) {
    for window in windows {
      let (id, pid, bundle, title) = describe(window)
      guard let pid, let bundle, !bundle.isEmpty,
        !masks.contains(where: { $0.matches(bundle, title) })
      else { continue }
      let owner = Owner(pid: pid, bundle: bundle)
      owners[id] = owner
      if masks.contains(where: { $0.title != nil && $0.matches(bundle, nil) }) {
        review[id] = owner
      }
    }
    masked = windows.count - owners.count
  }

  public func including<Window>(_ windows: [Window], id: (Window) -> UInt32) -> [Window] {
    windows.filter { owners[id($0)] != nil }
  }

  public func accepts(_ current: [(UInt32, Int32?, String?)], masks: [ScreenMask]) -> Bool {
    guard !owners.isEmpty else { return false }
    var pending = review
    for (id, pid, title) in current {
      guard let owner = pending.removeValue(forKey: id) else { continue }
      guard pid == owner.pid, !masks.contains(where: { $0.matches(owner.bundle, title) }) else {
        return false
      }
    }
    return pending.isEmpty
  }

  public func report(secure: Bool, _ send: (Int, Bool) -> Void) {
    send(masked, secure)
  }
}
