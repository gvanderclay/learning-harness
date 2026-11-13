import AppKit
import Connection
import SwiftUI
import Testing
import WebKit

@testable import Session
@testable import WebKitTestSupport

extension OffscreenReadingTests {
  @Test(.timeLimit(.minutes(1)), arguments: [false, true])
  func answerHandoffTimeline(batch: Bool) async throws {
    let fixture = OffscreenReadingHost()
    defer { fixture.close() }
    fixture.host.frame.size.height = 600
    let first = QuestionPresentation.probe(
      id: QuestionID("handoff-first"), text: "Why share the in-flight request?", details: nil,
      choices: [.init(value: "a", label: "Share one pending result."),
                .init(value: "b", label: "Start another request.")], multiSelect: false
    )
    let second = QuestionPresentation.probe(
      id: QuestionID("handoff-second"), text: "What happens for a second key?", details: nil,
      choices: [.init(value: "a", label: "Independent work."),
                .init(value: "b", label: "The same work.")], multiSelect: false
    )
    try await fixture.open(history: [
      .text(id: "start", author: .learner, text: "Start", failed: false),
      .question(id: first.id, content: first, answer: nil, reveal: nil),
    ] + (batch ? [.question(id: second.id, content: second, answer: nil, reveal: nil)] : []))
    try await fixture.settle("First question must finish rendering") {
      fixture.descendants(of: WKWebView.self).count == 4
        && fixture.geometries.last.map { $0.contentSize.height > 500 } == true
    }
    let webs = fixture.descendants(of: WKWebView.self)
    let page = try #require(webs.first)
    let fragments = Array(webs.dropFirst())
    // Wait for usable controls, not merely a mounted shell.
    try await fixture.wait("First card must be usable before Submit") {
      fragments.allSatisfy { handoffOpacity($0) > 0.999 }
    }
    let card = try #require(SessionReadingContent(entries: fixture.model.entries, progress: "")
      .pending)
    let start = Date().timeIntervalSince1970
    var samples: [String] = []
    var columns: [CGFloat] = []
    var removedBeforeMeasured = false
    var heldControlsChanged = false
    var pendingFrames: [NSRect] = []
    var pendingSpinnerFrame: NSRect?
    let originalPageHeight = page.frame.height
    func sample(_ event: String) {
      fixture.host.layoutSubtreeIfNeeded()
      CATransaction.flush()
      let g = fixture.geometries.last
      let stem = fragments[0]
      let opacity = stem.window == nil ? 0 : handoffOpacity(stem)
      if let g { columns.append(g.contentSize.height) }
      if stem.window == nil && page.frame.height <= originalPageHeight {
        removedBeforeMeasured = true
      }
      if stem.window != nil && card.result != nil && page.frame.height == originalPageHeight {
        let spinners = fixture.descendants(of: NSProgressIndicator.self)
        // Geometry callbacks can describe the next layout before AppKit installs its frames.
        // Compare the actual held controls, not new column geometry with old view frames.
        heldControlsChanged = heldControlsChanged
          || fragments.contains { $0.window == nil }
          || fragments.map { $0.convert($0.bounds, to: fixture.host) } != pendingFrames
          || spinners.count != 1
          || spinners.first.map { $0.convert($0.bounds, to: fixture.host) } != pendingSpinnerFrame
      }
      let frame = stem.convert(stem.bounds, to: fixture.host)
      samples
        .append(
          "\(Int((Date().timeIntervalSince1970 - start) * 1000)) \(event) native=\(opacity) frame=\(frame) page=\(page.frame.height) column=\(g?.contentSize.height ?? -1) offset=\(g?.contentOffset.y ?? -1) pending=\(card.submissionPending) spinners=\(fixture.descendants(of: NSProgressIndicator.self).count)"
        )
    }
    _ = try await page.boundedEvaluateJavaScript("""
    Object.defineProperty(document, 'visibilityState', {configurable:true, get: () => 'visible'});
    window.handoffLog = [];
    window.handoffStart = \(start * 1000);
    const capture = (event) => {
      const node = [...document.querySelectorAll("section")].find(n => n.dataset.sectionId === "saved:handoff-first");
      window.handoffLog.push({ms: performance.timeOrigin+performance.now()-window.handoffStart, event,
        review: !!node, opacity: node ? getComputedStyle(node).opacity : null,
        visibility: node ? getComputedStyle(node).visibility : null,
        top: node?.getBoundingClientRect().top, height: window.measureLesson()});
    };
    const original = window.measureConversation;
    window.measureConversation = () => { capture("measure"); return original(); };
    new MutationObserver(() => capture("DOM")).observe(document.querySelector("#content"), {childList:true, subtree:true, attributes:true});
    capture("start");
    """)
    fixture.geometryChanged = { _ in sample("geometry") }
    card.markSubmitting()
    sample("Submit")
    // Establish the pending paint before delivering the server result; do not assume that
    // a timed sleep gave SwiftUI a layout turn under the full suite's main-actor load.
    try await fixture.settle("Submit must paint its pending spinner") {
      fixture.descendants(of: NSProgressIndicator.self).count == 1
    }
    sample("pending")
    pendingFrames = fragments.map { $0.convert($0.bounds, to: fixture.host) }
    pendingSpinnerFrame = fixture.descendants(of: NSProgressIndicator.self).first.map {
      $0.convert($0.bounds, to: fixture.host)
    }
    fixture.sink.yield(.saved(revision: 1, item: .question(
      id: first.id, content: first,
      answer: .probe(
        values: ["a"],
        dontKnow: false,
        confidence: 50,
        correct: true,
        thinking: nil,
        readingThinking: nil
      ),
      reveal: .probe(correctValues: ["a"], explanation: "Share the pending work.")
    )))
    try await fixture.settle("Review and sibling question must finish the handoff") {
      sample("poll")
      let current = fixture.descendants(of: WKWebView.self)
      return fragments[0].window == nil && page.frame.height > originalPageHeight
        &&
        (!batch ||
          (current.count == 4 && current.dropFirst().allSatisfy { handoffOpacity($0) > 0.999 }))
    }
    let handoffColumns = columns
    let finalColumn = fixture.geometries.last?.contentSize.height ?? 0
    if !batch {
      fixture.sink.yield(.started(TurnID("reply")))
      fixture.sink.yield(.progress(
        turn: TurnID("reply"),
        message: "reply",
        text: "Now use a separate request for each key.",
        replace: false
      ))
      try await Task.sleep(for: .milliseconds(300))
      sample("reply")
    }
    fixture.geometryChanged = nil
    #expect(
      !heldControlsChanged,
      "The submitted controls and spinner must keep their footprint until the handoff"
    )
    #expect(
      !removedBeforeMeasured,
      "The native card must remain until the review has rendered and measured"
    )
    #expect(
      (handoffColumns.min() ?? 0) >= min(handoffColumns.first ?? 0, finalColumn) - 1,
      "No transient collapse below either settled endpoint"
    )
    let dom = try await page
      .boundedEvaluateJavaScript("JSON.stringify(window.handoffLog)") as? String ?? ""
    print("HANDOFF batch=\(batch)\n" + samples.joined(separator: "\n") + "\nDOM " + dom)
    #expect(!fixture.window.isVisible)
  }

  @Test(.timeLimit(.minutes(1)))
  func failedReviewRenderReleasesTheSubmittedCard() async throws {
    let fixture = OffscreenReadingHost()
    defer { fixture.close() }
    let question = QuestionPresentation.recall(
      id: QuestionID("failed-review"),
      text: "Explain the choice.",
      details: nil
    )
    try await fixture.open(history: [.question(
      id: question.id,
      content: question,
      answer: nil,
      reveal: nil
    )])
    try await fixture
      .settle("Question must mount") { fixture.descendants(of: WKWebView.self).count == 2 }
    let webs = fixture.descendants(of: WKWebView.self)
    let page = try #require(webs.first)
    let stem = try #require(webs.last)
    let deadline = ContinuousClock.now + .seconds(8)
    while try await page.boundedEvaluateJavaScript(
      "typeof window.renderConversation === 'function' && window.measureConversation().contentApplied"
    ) as? Bool !=
      true {
      try #require(
        ContinuousClock.now < deadline,
        "Initial document must render before injecting failure"
      )
      try await Task.sleep(for: .milliseconds(10))
    }
    _ = try await page
      .boundedEvaluateJavaScript(
        "window.renderConversation = () => { throw new Error('Test render failure'); }; null;"
      )
    let card = try #require(SessionReadingContent.firstPending(in: fixture.model.entries))
    card.markSubmitting()
    fixture.sink.yield(.saved(revision: 1, item: .question(
      id: question.id, content: question, answer: .recall(text: "Share work", thinking: nil),
      reveal: .recall(committedAnswer: "Share work")
    )))
    try await fixture.wait("Authoritative answer must arrive") { card.result != nil }
    try await fixture.wait("Failed page must not strand the disabled card") { stem.window == nil }
    #expect(SessionReadingContent.firstPending(in: fixture.model.entries) == nil)
    #expect(fixture.descendants(of: NSProgressIndicator.self).isEmpty)
    #expect(!fixture.window.isVisible)
  }

  private func handoffOpacity(_ view: NSView) -> Float {
    guard !view.isHiddenOrHasHiddenAncestor, let first = view.layer else { return 0 }
    var value: Float = 1
    var ancestor: CALayer? = first
    while let layer = ancestor {
      value *= (layer.presentation() ?? layer).opacity
      ancestor = layer.superlayer
    }
    return value
  }
}
