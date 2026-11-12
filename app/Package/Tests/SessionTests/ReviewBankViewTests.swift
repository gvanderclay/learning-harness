import AppKit
@testable import Connection
import Questions
import SwiftUI
import Testing
@testable import Session

@Suite(.serialized) @MainActor
struct ReviewBankViewTests {
  @Test(.timeLimit(.minutes(1)), arguments: [480.0, 980.0])
  func inboxHasSourceAndDueAttemptControlsWithinReadingWidth(width: Double) async throws {
    OffscreenReadingHost.requestAccessibilityTree()
    let fixture = OffscreenReadingHost()
    defer { fixture.close() }
    let item = ReviewBankTests.item
    let model = ReviewBankModel(transport: .init(load: { .init(items: [item]) },
                                                 command: { _ in
                                                   .pending(ReviewBankTests.pending) }))
    var opened: SessionID?
    fixture.window.setContentSize(.init(width: width, height: 900))
    fixture.host
      .rootView = AnyView(ReviewBankView(model: model) { opened = $0 }.frame(width: width))
    try await fixture.wait("Review inbox loaded") {
      !model.inbox.items.isEmpty && (try? fixture.accessibilityElement("Review question")) != nil
    }
    let source = try fixture.accessibilityElement("Open source session")
    _ = source.perform(NSSelectorFromString("accessibilityPerformPress"))
    #expect(opened == item.sessionID)
    let review = try fixture.accessibilityElement("Review question")
    let frame = try #require(review.value(forKey: "accessibilityFrame") as? NSRect)
    let bounds = fixture.window.convertToScreen(fixture.host.frame)
    #expect(frame.minX >= bounds.minX && frame.maxX <= bounds.maxX)
    #expect(fixture.host.frame.width <= width + 1)
    _ = review.perform(NSSelectorFromString("accessibilityPerformPress"))
    try await fixture.wait("Durably issued native attempt") { model.active?.id == "fresh" }
    #expect(model.card?.result == nil)
  }
}
