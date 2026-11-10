import AppKit
import Connection
import Testing
import WebKit

@testable import Session
@testable import WebKitTestSupport

@Suite(.serialized)
@MainActor
struct OffscreenTeachingTests {
  @Test(.timeLimit(.minutes(1)), arguments: [false, true])
  func startingPointSeparatesLearnerListAndTutorNotes(legacy: Bool) async throws {
    let fixture = OffscreenReadingHost()
    defer { fixture.close() }
    let notes = "Floor: independent reads (90%). Ceiling: coordination across processes (70%)."
    let otherNotes = "Floor: process-local promises. Ceiling: sharing work across machines."
    let summary = "Build from fan-out; teach process-local coordination first."
    let points = ["Cache reads: You can trace independent reads.",
                  "You lose the connection when callers share work.",
                  "Coordination: You can explain a process-local promise.",
                  "You'll start by tracing separate processes."]
    let learner = """
    - **Cache reads:** You can trace independent reads.
    - You lose the connection when callers share work.
    - **Coordination:** You can explain a process-local promise.
    - You'll start by tracing separate processes.
    """
    try await fixture.open(history: [
      .handoff(id: "assessment", assessment: .init(
        strands: [.init(name: "Cache reads", assessment: notes),
                  .init(name: "Coordination", assessment: otherNotes)], summary: summary,
        forLearner: legacy ? nil : learner))
    ], phase: .plan)
    let web = try await webView(fixture)
    try await poll("starting point", fixture) {
      try await web.boundedEvaluateJavaScript(
        "document.querySelector('h2')?.textContent === 'Your starting point'") as? Bool == true
    }
    let result = try await web.boundedJavaScript(
      """
      const section = document.querySelector('.conversation > section');
      const details = section.querySelector('details');
      return {
        items: [...section.querySelectorAll(':scope > .lesson-markdown li')].map(n => n.textContent),
        labels: [...section.querySelectorAll(':scope > .lesson-markdown li strong')].map(n => n.textContent),
        disclosure: details?.querySelector('summary').textContent ?? '',
        open: details?.open ?? false,
        visibleNotes: section.innerText.includes('Floor:'),
        notes: [...section.querySelectorAll('h3')].map(n => n.nextElementSibling.textContent.trim()),
        summary: (details ?? section).lastElementChild.textContent.trim()
      };
      """, arguments: [:], in: nil, contentWorld: .page)
    let values = try #require(result as? [String: Any])
    #expect(values["items"] as? [String] == (legacy ? [] : points))
    #expect(values["disclosure"] as? String == (legacy ? "" : "What the tutor was given"))
    #expect(values["open"] as? Bool == false)
    #expect(values["visibleNotes"] as? Bool == legacy)
    #expect(values["notes"] as? [String] == [notes, otherNotes])
    #expect(values["labels"] as? [String] == (legacy ? [] : ["Cache reads:", "Coordination:"]))
    #expect(values["summary"] as? String == summary)
    if legacy == false {
      _ = try await web
        .boundedEvaluateJavaScript("document.querySelector('details > summary').click()")
      try await poll("expanded tutor notes", fixture) {
        fixture.model.expandedDisclosures.contains("assessment")
      }
      let expanded = SessionReadingContent(
        entries: fixture.model.entries, progress: "",
        expandedDisclosures: fixture.model.expandedDisclosures)
      #expect(expanded.sections.first?.expanded == true)
      let visible = try await web.boundedEvaluateJavaScript(
        "document.querySelector('.conversation > section').innerText.includes('Floor:')") as? Bool
      #expect(visible == true)
    }
    #expect(fixture.window.isVisible == false)
  }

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
    try await fixture.open(history: [
      .text(
        id: "map", author: .tutor,
        text: LearningMapDiagram.fenced(map, current: "end"), failed: false)
    ])
    let web = try await webView(fixture)
    try await poll("current map rendering", fixture) {
      try await web.boundedEvaluateJavaScript(
        "document.querySelector('.diagram')?.dataset.diagramState === 'rendered'") as? Bool == true
    }
    let result = try await web.boundedJavaScript(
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
        .handoff(
          id: "h",
          assessment: .init(strands: [.init(name: "S", assessment: "A")], forLearner: nil)),
        .plan(id: "p1", map: map),
      ], phase: .plan)
    let web = try await webView(fixture)
    func evaluate(_ script: String) async throws -> String? {
      try await web.boundedEvaluateJavaScript(script) as? String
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
