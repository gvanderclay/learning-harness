import AppKit
import Connection
import Testing

@testable import Session

@Suite(.serialized)
@MainActor
struct ShellPolishTests {
  @Test func jumpReturnsToBottomAndFollowingUsesTheExistingPolicy() async throws {
    OffscreenReadingHost.requestAccessibilityTree()
    let fixture = OffscreenReadingHost()
    defer { fixture.close() }
    try await fixture.open()
    try await fixture.settle("Initial bottom") {
      fixture.geometries.last.map {
        $0.contentSize.height > 2000 && abs($0.contentSize.height - $0.visibleRect.maxY) < 1
      } ?? false
    }
    let height = try #require(fixture.geometries.last?.contentSize.height)
    try await fixture.scrollNatively(to: 400)
    try await fixture.settle("Reader away") {
      fixture.geometries.last.map { abs($0.visibleRect.minY - 400) < 1 } ?? false
    }
    fixture.sink.yield(.saved(revision: 1, item: .text(
      id: "newer", author: .tutor, text: OffscreenReadingHost.passages, failed: false
    )))
    try await fixture.wait("New content and jump control") {
      (fixture.geometries.last?.contentSize.height ?? 0) > height + 1000
        && (try? fixture.accessibilityElement("Jump to latest")) != nil
    }
    #expect(abs((fixture.geometries.last?.visibleRect.minY ?? 0) - 400) < 1)
    let button = try fixture.accessibilityElement("Jump to latest")
    _ = button.perform(NSSelectorFromString("accessibilityPerformPress"))
    try await fixture.settle("Jump lands at bottom") {
      fixture.geometries.last.map { ReadingScrollGeometry.measure($0).atBottom } ?? false
    }
    fixture.sink.yield(.saved(revision: 2, item: .text(
      id: "followed", author: .tutor, text: OffscreenReadingHost.passages, failed: false
    )))
    try await fixture.wait("Following resumes after Jump") {
      fixture.geometries.last.map {
        $0.contentSize.height > height * 2.5 && ReadingScrollGeometry.measure($0).atBottom
      } ?? false
    }
    #expect(!fixture.window.isVisible && !fixture.window.isKeyWindow)
  }

  @Test(arguments: [false, true])
  func toolbarSeparatorIsOnePixelAtTheVisibleContentInsetBoundary(dark: Bool) async throws {
    let fixture = OffscreenReadingHost()
    defer { fixture.close() }
    fixture.window.appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
    try await fixture.open()
    try await fixture.settle("Native toolbar inset") {
      fixture.geometries.last
        .map { $0.contentInsets.top > 0 && $0.contentSize.height > 2000 } ?? false
    }
    let geometry = try #require(fixture.geometries.last)
    let native = try #require(fixture.descendants(of: NSScrollView.self).first)
    let scrollRect = fixture.host.convert(native.bounds, from: native)
    let boundary = scrollRect.minY + geometry.contentInsets.top
    #expect(boundary >= 0 && boundary < fixture.host.bounds.height)
    let bitmap = try #require(fixture.host.bitmapImageRepForCachingDisplay(in: fixture.host.bounds))
    fixture.host.cacheDisplay(in: fixture.host.bounds, to: bitmap)
    let scale = Double(bitmap.pixelsHigh) / fixture.host.bounds.height
    func brightness(x: Int, y: Int) throws -> Double {
      let color = try #require(bitmap.colorAt(x: x, y: y)?.usingColorSpace(.sRGB))
      return (color.redComponent + color.greenComponent + color.blueComponent) / 3
    }
    let canvas = try brightness(x: 0, y: 0)
    let rows = try (0..<bitmap.pixelsHigh / 2).filter {
      // Ignore sub-8-bit canvas dithering, not the semantic separator's contrast.
      try abs(brightness(x: 0, y: $0) - canvas) > 0.02
    }
    #expect(rows.count == 1, "A single physical row, not an extra inset or hidden titlebar line.")
    let row = try #require(rows.first)
    #expect(abs(Double(row) / scale - boundary) <= 1 / scale)
    #expect(try abs(brightness(x: bitmap.pixelsWide - 1, y: row) - canvas) > 0.02)
    #expect(!fixture.window.isVisible && !fixture.window.isKeyWindow)
  }

  @Test func finiteBeatSleepsBetweenPlays() {
    #expect(WorkingStatusView.dotOpacity(at: 0) == 1)
    #expect(abs(WorkingStatusView.dotOpacity(at: 0.2) - 0.35) < 0.0001)
    #expect(WorkingStatusView.dotOpacity(at: 0.4) == 1)
    #expect(WorkingStatusView.dotOpacity(at: 4.9) == 1)
    #expect(abs(WorkingStatusView.dotOpacity(at: 5.2) - 0.35) < 0.0001)
  }

  @Test func emptyRunningComposerOffersStopWithoutLosingQueuedText() async throws {
    OffscreenReadingHost.requestAccessibilityTree()
    let fixture = OffscreenReadingHost()
    defer { fixture.close() }
    try await fixture.open(history: [])
    fixture.model.apply(.started(TurnID("working")))
    try await fixture.wait("Running state") { fixture.model.isRunning }
    #expect(SessionView.status(fixture.model, connectingShown: false) == "Working…")
    try await fixture.wait("Empty running composer shows Stop") {
      (try? fixture.accessibilityElement("Stop")) != nil
    }
    fixture.model.draft = "Also cover failure"
    fixture.host.layoutSubtreeIfNeeded()
    try await fixture.wait("Typed running composer shows Send") {
      (try? fixture.accessibilityElement("Send")) != nil
    }
    #expect(fixture.model.canSend)
    #expect(fixture.model.draft == "Also cover failure")
    fixture.model.apply(.writingQuestion(occurrence: "quiz", name: "quiz"))
    #expect(SessionView.status(fixture.model, connectingShown: false) == "Writing a question…")
  }
}
