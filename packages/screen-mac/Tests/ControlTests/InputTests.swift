import AppKit
import XCTest
@testable import pitter_control

final class InputTests: XCTestCase {
  func testWindowOrder() {
    let a = CGRect(x: 0, y: 0, width: 100, height: 100)
    let b = a.offsetBy(dx: 4, dy: 8)
    let first = WindowIdentity(id: 17, frame: a)
    let second = WindowIdentity(id: 81, frame: b)
    XCTAssertEqual(first.index(in: [a, b], candidates: [first, second]), 0)
    XCTAssertEqual(first.index(in: [b, a], candidates: [second, first]), 1)
    XCTAssertNil(first.index(in: [b], candidates: [second]))
    XCTAssertNil(first.index(in: [a, a], candidates: [first]))
    XCTAssertNil(first.index(in: [a], candidates: [first, WindowIdentity(id: 18, frame: a)]))
  }
}

extension InputTests {
  private func plan(_ json: String) throws -> InputEvents? {
    let frame = CGRect(x: -20, y: 45, width: 100, height: 50)
    let input = try JSONDecoder().decode(Input.self, from: Data(#"{"action":\#(json),"front":true}"#.utf8))
    return InputEvents(input, window: WindowIdentity(id: 81, frame: frame), resolve: { at, _, _ in at?.resolve(in: frame) })
  }

  func testKeyPairsAndBlockedShortcuts() throws {
    for spec in ["CmdOrCtrl+Q", "Shift+Command+Q", "Cmd+Tab", "Ctrl+Alt+Cmd+Escape", "Invalid+Key"] {
      XCTAssertNil(Shortcut(spec))
    }
    let events = try XCTUnwrap(plan(#"{"kind":"key","key":"CmdOrCtrl+A"}"#))
    XCTAssertTrue(events.steps[0].event.flags.contains(.maskCommand))
    var sent = [CGEventType]()
    XCTAssertFalse(try events.send(check: { _ in false }, post: { sent.append($0.type) }))
    XCTAssertTrue(sent.isEmpty)
    XCTAssertTrue(try events.send(check: { _ in true }, post: { sent.append($0.type) }))
    XCTAssertEqual(sent, [.keyDown, .keyUp])
  }

  func testWindowPointsAndClicks() throws {
    XCTAssertNil(try plan(#"{"kind":"click","at":{"x":100,"y":0}}"#))
    XCTAssertNil(try plan(#"{"kind":"drag","fromAt":{"x":2,"y":2},"toAt":{"x":1,"y":-1}}"#))
    let events = try XCTUnwrap(plan(#"{"kind":"click","button":"right","with":"Shift","count":2,"at":{"x":1,"y":2}}"#))
    XCTAssertEqual(events.points, [CGPoint(x: -19, y: 47), CGPoint(x: -19, y: 47)])
    XCTAssertEqual(events.steps.last?.event.type, .rightMouseDown)
    XCTAssertEqual(events.steps.last?.release?.type, .rightMouseUp)
    XCTAssertTrue(events.steps[0].event.flags.contains(.maskShift))
    XCTAssertEqual(events.steps.last?.event.getIntegerValueField(.mouseEventClickState), 2)
    let scroll = try XCTUnwrap(plan(#"{"kind":"scroll","at":{"x":0,"y":0},"to":"down","pages":1}"#))
    XCTAssertEqual(scroll.steps[0].event.type, .scrollWheel)
  }

  func testDragStopsAndReleasesAtLastAllowedPoint() throws {
    let events = try XCTUnwrap(plan(#"{"kind":"drag","fromAt":{"x":1,"y":1},"toAt":{"x":81,"y":1}}"#))
    var sent = [CGEvent]()
    XCTAssertThrowsError(try events.send(check: { _ in sent.count < 2 }, post: { sent.append($0) }))
    XCTAssertEqual(sent.map(\.type), [.leftMouseDown, .leftMouseDragged, .leftMouseUp])
    XCTAssertEqual(sent.last?.location, CGPoint(x: 6, y: 1))
  }
}

extension InputTests {
  func testPointerEventsKeepTheVerifiedWindow() throws {
    for action in [#"{"kind":"click","at":{"x":20,"y":10}}"#,
                   #"{"kind":"drag","fromAt":{"x":1,"y":1},"toAt":{"x":81,"y":1}}"#,
                   #"{"kind":"scroll","at":{"x":10,"y":8},"to":"down"}"#] {
      let events = try XCTUnwrap(plan(action))
      for step in events.steps {
        for event in [step.event, step.release].compactMap({ $0 }) {
          XCTAssertEqual(NSEvent(cgEvent: event)?.windowNumber, 81)
          let point = try XCTUnwrap(step.point)
          XCTAssertEqual(event.location, CGPoint(x: point.x + 20, y: point.y - 45))
        }
      }
    }
  }
}
