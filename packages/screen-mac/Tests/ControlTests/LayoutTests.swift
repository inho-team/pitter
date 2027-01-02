import AppKit
import XCTest
@testable import pitter_control

final class LayoutTests: XCTestCase {
  private let window = CGRect(x: -10, y: 20, width: 300, height: 200)
  private let save = (label: "button Save", frame: Optional(CGRect(x: 12, y: 24, width: 80, height: 24)))
  private let delete = (label: "button Delete", frame: Optional(CGRect(x: 100, y: 24, width: 80, height: 24)))

  private func of(_ rows: [(label: String, frame: CGRect?)]) -> String {
    Layout.digest(window: 7, frame: window, rows: rows)
  }

  func testTheSameWindowGivesTheSameValueAsOnWindows() {
    XCTAssertEqual(of([save, (label: "group 한글", frame: nil)]), "52dd85771ecb099947fe03adbbced16d9c6cbec3a5d2d5482a23e032a15277a2")
  }

  func testAMovedHiddenOrRelabeledControlChangesTheValue() {
    let before = of([save, delete])
    XCTAssertEqual(before, of([save, delete]))
    XCTAssertNotEqual(before, of([(label: save.label, frame: save.frame?.offsetBy(dx: 0, dy: 24)), delete]))
    XCTAssertNotEqual(before, of([delete]))
    XCTAssertNotEqual(before, of([delete, save]))
    XCTAssertNotEqual(before, of([(label: save.label, frame: nil), delete]))
    XCTAssertNotEqual(before, of([(label: "button Saved", frame: save.frame), delete]))
    XCTAssertNotEqual(of([(label: "ab", frame: nil), (label: "c", frame: nil)]),
                      of([(label: "a", frame: nil), (label: "bc", frame: nil)]))
    XCTAssertNotEqual(Layout.digest(window: 7, frame: window, rows: []),
                      Layout.digest(window: 7, frame: window.offsetBy(dx: 1, dy: 0), rows: []))
  }

  func testOnlyPlacesOnTheScreenNeedTheLayout() throws {
    func usesPoint(_ action: String) throws -> Bool {
      try JSONDecoder().decode(Input.self, from: Data(#"{"action":\#(action),"expectedLayout":"ab"}"#.utf8)).usesPoint
    }
    XCTAssertTrue(try usesPoint(#"{"kind":"click","at":{"x":1,"y":2}}"#))
    XCTAssertTrue(try usesPoint(#"{"kind":"scroll","at":{"x":1,"y":2},"to":"down"}"#))
    XCTAssertTrue(try usesPoint(#"{"kind":"drag","fromAt":{"x":1,"y":2},"toAt":{"x":3,"y":4}}"#))
    XCTAssertFalse(try usesPoint(#"{"kind":"click","element":3}"#))
    XCTAssertFalse(try usesPoint(#"{"kind":"drag","from":1,"to":2}"#))
    XCTAssertFalse(try usesPoint(#"{"kind":"key","key":"Tab"}"#))
  }
}
