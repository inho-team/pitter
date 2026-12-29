import XCTest

@testable import KrillScreenCore

final class PrivacyTests: XCTestCase {
  func testMasks() throws {
    let json =
      #"{"type":"start","masks":[{"appId":"com.safe.*","title":"Bank.*"},{"appId":"consent"}]}"#
    guard case .protectedStart(let masks) = try Message(json: Data(json.utf8)) else {
      return XCTFail("Expected protected start")
    }
    XCTAssertTrue(masks[0].matches("com.SAFE", "my bank.* account"))
    XCTAssertTrue(masks[0].matches("com.safe.helper", nil))
    XCTAssertFalse(masks[0].matches("com.safe", "Banking"))
    XCTAssertFalse(masks[0].matches("com.safer", "Bank.*"))
    XCTAssertTrue(masks[1].matches("Consent", ""))
  }
}

private struct Layer {
  let id: UInt32
  let app: String?
  let title: String?
  let range: Range<Int>
  let color: UInt8
  var pid: Int32 = 7
}

extension PrivacyTests {
  private var rules: [ScreenMask] {
    [ScreenMask(appId: "com.vault.*", title: nil), ScreenMask(appId: "browser", title: "bank")]
  }

  private func selection(_ layers: [Layer]) -> ScreenSelection {
    ScreenSelection(layers, masks: rules) { ($0.id, $0.pid, $0.app, $0.title) }
  }

  // Simulate the compositor with the exact window list passed to ScreenCaptureKit.
  private func pixels(_ layers: [Layer], _ selected: ScreenSelection) -> [UInt8] {
    var row = [UInt8](repeating: 0, count: 6)
    for layer in selected.including(layers, id: { $0.id }) {
      for x in layer.range where row.indices.contains(x) { row[x] = layer.color }
    }
    return row
  }

  func testMovingAndStackingWindows() {
    let page = Layer(id: 1, app: "browser", title: "news", range: 1..<5, color: 42)
    let selected = selection([page])
    for x in -3...6 {
      let vault = Layer(id: 2, app: "com.Vault.helper", title: nil, range: x..<(x + 4), color: 255)
      let unknown = Layer(id: 3, app: nil, title: nil, range: 0..<6, color: 254)
      for layers in [[page, vault, unknown], [vault, page, unknown]] {
        let refreshed = selection(layers)
        XCTAssertEqual(refreshed.masked, 2)
        XCTAssertEqual(pixels(layers, selected), [0, 42, 42, 42, 42, 0])
        XCTAssertEqual(pixels(layers, refreshed), [0, 42, 42, 42, 42, 0])
      }
    }
  }

  func testTitleChangesBeforeRefreshAndOwnerReplacement() {
    let page = Layer(id: 1, app: "browser", title: "news", range: 0..<6, color: 42)
    let selected = selection([page])
    XCTAssertTrue(selected.accepts([(1, 7, "sports")], masks: rules))
    XCTAssertFalse(selected.accepts([], masks: rules))
    XCTAssertFalse(selected.accepts([(1, 8, "news")], masks: rules))
    for name: String? in [nil, "", "My BANK account"] {
      let bank = Layer(id: 1, app: "browser", title: name, range: 0..<6, color: 255)
      XCTAssertFalse(selected.accepts([(1, 7, name)], masks: rules))
      let refreshed = selection([bank])
      XCTAssertEqual(pixels([bank], refreshed), [0, 0, 0, 0, 0, 0])
      XCTAssertFalse(refreshed.accepts([], masks: rules))
    }
    var replacement = page
    replacement.pid = 8
    XCTAssertNotEqual(selected.owners, selection([replacement]).owners)
  }

  func testSecureInputReportsWithoutEndingFilteredRemoteView() {
    let page = Layer(id: 1, app: "browser", title: "news", range: 0..<6, color: 42)
    let vault = Layer(id: 2, app: "com.vault", title: nil, range: 0..<6, color: 255)
    let selected = selection([page, vault])
    var received = [Bool]()
    for secure in [false, true, false] {
      selected.report(secure: secure) { count, enabled in
        XCTAssertEqual(count, 1)
        received.append(enabled)
      }
      XCTAssertTrue(selected.accepts([(1, 7, "news")], masks: rules))
      XCTAssertEqual(pixels([page, vault], selected), [42, 42, 42, 42, 42, 42])
    }
    XCTAssertEqual(received, [false, true, false])
  }
}
