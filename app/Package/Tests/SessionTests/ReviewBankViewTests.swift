import AppKit
@testable import Connection
import Questions
import SwiftUI
import Testing
import WebKit
@testable import WebKitTestSupport
@testable import Session

@Suite(.serialized) @MainActor
struct ReviewBankViewTests {
  @Test(.timeLimit(.minutes(1)))
  func switchingUnresolvedAttemptsRemountsReadinessAndClearsTheDisplayedDraft() async throws {
    let fixture = OffscreenReadingHost()
    defer { fixture.close() }
    let first = ReviewBankTests.item
    let second = ReviewBank.Item(
      id: "other-item", sessionID: first.sessionID, questionID: "other-question",
      text: "Other question", dueAt: first.dueAt, version: 1, isMistake: false,
      reviewCount: 0, suspensionReason: nil
    )
    let next = ReviewBank.Pending(
      id: "other-attempt", itemID: second.id, version: 1,
      question: .probe(
        id: QuestionID("other-attempt"), text: "Other question", details: nil,
        choices: [.init(value: "a", label: "Other A"), .init(value: "b", label: "Other B")],
        multiSelect: false
      )
    )
    let model = ReviewBankModel(transport: .init(
      load: { .init(items: [first, second], pending: [ReviewBankTests.pending, next]) },
      command: { _ in throw ConnectionFailure.invalidResponse }
    ))
    fixture.host.rootView = AnyView(ReviewBankView(model: model) { _ in })
    await model.load()
    await model.start(first)
    try await fixture.wait("First attempt must render and finish its arrival") {
      let webs = fixture.descendants(of: WKWebView.self)
      return webs.count == 3 && webs.allSatisfy { self.effectiveOpacity($0) > 0.999 }
    }
    let previous = try #require(model.card)
    previous.toggle("a")
    previous.draft.thinking = "First attempt draft"
    let old = Set(fixture.descendants(of: WKWebView.self).map(ObjectIdentifier.init))
    await model.start(second)
    let current = try #require(model.card)
    #expect(current.id.value == next.id)
    #expect(current !== previous)
    #expect(current.draft.selected.isEmpty)
    #expect(current.draft.thinking.isEmpty)
    #expect(previous.draft.thinking == "First attempt draft")
    try await fixture
      .wait("Switching unresolved attempts must remount the question's ready state") {
        let webs = fixture.descendants(of: WKWebView.self)
        return webs.count == 3 && webs.allSatisfy { !old.contains(ObjectIdentifier($0)) }
      }
    let webs = fixture.descendants(of: WKWebView.self)
    // A liveness bound: under the full parallel `just check` the main actor can stall for over a
    // second (decisions §38, question arrival), so a tight wall-clock ceiling timed the runner.
    let deadline = ContinuousClock.now + .seconds(15)
    var ready = false
    repeat {
      fixture.host.layoutSubtreeIfNeeded()
      CATransaction.flush()
      let opacity = webs.map(effectiveOpacity)
      var rendered: [Bool] = []
      for web in webs {
        let text = try? await web.boundedEvaluateJavaScript(
          "document.querySelector('#content')?.innerText ?? ''"
        ) as? String
        rendered.append(text?.contains("Other") == true)
      }
      ready = rendered.allSatisfy { $0 }
      if !ready { #expect(opacity.allSatisfy { $0 < 0.01 }) }
      try #require(ContinuousClock.now < deadline, "The next attempt must become usable")
      try await Task.sleep(for: .milliseconds(10))
    } while !ready || webs.contains { effectiveOpacity($0) < 0.999 }
    #expect(!fixture.window.isVisible)
  }

  private func effectiveOpacity(_ view: NSView) -> Float {
    guard !view.isHiddenOrHasHiddenAncestor, let first = view.layer else { return 0 }
    var opacity: Float = 1
    var ancestor: CALayer? = first
    while let layer = ancestor {
      opacity *= (layer.presentation() ?? layer).opacity
      ancestor = layer.superlayer
    }
    return opacity
  }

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
