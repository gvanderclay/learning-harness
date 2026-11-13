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
