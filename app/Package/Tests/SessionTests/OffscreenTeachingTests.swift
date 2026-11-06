import AppKit
import Connection
import Testing
import WebKit

@testable import Session

@Suite(.serialized)
@MainActor
struct OffscreenTeachingTests {
  @Test(.timeLimit(.minutes(1)))
  func mapRendersInTheReadingColumnAndPositionFollowsTaggedQuestions() async throws {
    let fixture = OffscreenReadingHost()
    defer { fixture.close() }
    let map = LearningMap(
      version: 1,
      nodes: [.init(id: "load", title: "Load"), .init(id: "cache", title: "Cache")],
      edges: [.init(from: "load", to: "cache")])
    try await fixture.open(
      history: [
        .handoff(id: "h", assessment: .init(strands: [.init(name: "S", assessment: "A")])),
        .plan(id: "p1", map: map),
      ], phase: .plan, mode: .teacher)
    let web = try await webView(fixture)
    func evaluate(_ script: String) async throws -> String? {
      try await web.evaluateJavaScript(script) as? String
    }
    try await poll("map diagram", fixture) {
      try await evaluate("document.querySelector('.diagram')?.dataset.diagramState ?? ''")
        == "rendered"
    }
    let headings = try await evaluate(
      "[...document.querySelectorAll('h2')].map(n => n.textContent).join('|')")
    #expect(headings == "Your starting point|Learning map")
    let before = try await evaluate(
      "[...document.querySelectorAll('.lesson-label')].map(n => n.textContent).join('|')")
    #expect(before?.contains("You are here") == false, "no tagged question, no position")
    fixture.sink.yield(.question(
      .recall(id: QuestionID("q1"), text: "Predict", details: nil),
      tag: TeachingTag(nodeID: "cache", kind: .predict)))
    try await poll("position label", fixture) {
      try await evaluate(
        "[...document.querySelectorAll('.lesson-label')].map(n => n.textContent).join('|')")?
        .contains("You are here: Cache") == true
    }
    try await poll("emphasised node", fixture) {
      try await evaluate("String(document.querySelectorAll('.diagram .current').length)") == "1"
    }
    #expect(fixture.model.phase == .teach)
  }

  private func webView(_ fixture: OffscreenReadingHost) async throws -> WKWebView {
    var found: WKWebView?
    try await fixture.wait("Conversation web view") {
      found = fixture.descendants(of: WKWebView.self).first
      return found != nil
    }
    return try #require(found)
  }

  /// Deadline-bounded readiness polling for asynchronous renderer work.
  private func poll(
    _ description: String, _ fixture: OffscreenReadingHost,
    until predicate: () async throws -> Bool
  ) async throws {
    let deadline = ContinuousClock.now + .seconds(8)
    while try await !predicate() {
      guard ContinuousClock.now < deadline else {
        throw NSError(domain: "OffscreenTeachingTests", code: 1, userInfo: [
          NSLocalizedDescriptionKey: "Timed out: \(description)",
        ])
      }
      fixture.host.layoutSubtreeIfNeeded()
      try await Task.sleep(for: .milliseconds(20))
    }
  }
}
