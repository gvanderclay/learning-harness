import AppKit
import Connection
import Testing
import WebKit

@testable import Session

@Suite(.serialized)
@MainActor
struct OffscreenTeachingTests {
  @Test(.timeLimit(.minutes(1)), arguments: [false, true])
  func learningMapSourceRendersWithCurrentNodeEmphasis(dark: Bool) async throws {
    let fixture = OffscreenReadingHost()
    defer { fixture.close() }
    fixture.window.appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
    let map = LearningMap(
      version: 1,
      nodes: [.init(id: "load", title: "Load"),
              .init(id: "end", title: "Reserved \"word\" <b> C#")],
      edges: [.init(from: "load", to: "end")])
    let source = LearningMapDiagram.source(map, current: "end")
    try await fixture.open(history: [
      .text(id: "map", author: .tutor, text: "```mermaid\n\(source)\n```", failed: false)
    ])
    let web = try await webView(fixture)
    try await poll("current map rendering", fixture) {
      try await web.evaluateJavaScript(
        "document.querySelector('.diagram')?.dataset.diagramState === 'rendered'") as? Bool == true
    }
    let result = try await web.callAsyncJavaScript(
      """
      const figure = document.querySelector('.diagram');
      const current = figure.querySelectorAll('.current');
      return {
        emphasised: current.length === 1,
        stroke: getComputedStyle(current[0].querySelector('rect')).strokeWidth,
        weight: getComputedStyle(current[0].querySelector('.nodeLabel')).fontWeight,
        label: figure.textContent.includes('Reserved "word" <b> C#'),
        nodes: figure.querySelectorAll('.node').length,
        dark: matchMedia('(prefers-color-scheme: dark)').matches
      };
      """, arguments: [:], in: nil, contentWorld: .page)
    let values = try #require(result as? [String: Any])
    #expect(values["emphasised"] as? Bool == true)
    #expect(values["label"] as? Bool == true)
    #expect(values["nodes"] as? Int == 2)
    #expect(values["stroke"] as? String == "2px")
    #expect(values["weight"] as? String == "500")
    #expect(values["dark"] as? Bool == dark)
  }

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
