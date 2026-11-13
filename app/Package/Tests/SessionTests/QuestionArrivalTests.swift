import AppKit
import Connection
import SwiftUI
import Testing
import WebKit

@testable import Session
@testable import WebKitTestSupport

extension OffscreenReadingTests {
  /// Same authoritative sibling swap as a probe batch, without an animated transaction.
  /// Inspect rendered layer opacity, not the SwiftUI target value; WebKit may still be blank.
  @Test(.timeLimit(.minutes(1)), arguments: [false, true])
  func siblingQuestionWaitsForFragmentsBeforeArriving(check: Bool) async throws {
    let reduced = NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
    let fixture = OffscreenReadingHost()
    defer { fixture.close() }
    fixture.host.frame.size.height = 1000
    let first = QuestionPresentation.probe(
      id: QuestionID("first"), text: "First question", details: nil,
      choices: [.init(value: "a", label: "First A"), .init(value: "b", label: "First B")],
      multiSelect: false
    )
    let second = QuestionPresentation.probe(
      id: QuestionID("second"), text: "Second question with $x^2$.", details: "Rich **details**.",
      choices: [.init(value: "a", label: "Second A", description: "Description A"),
                .init(value: "b", label: "Second B", description: "Description B")],
      multiSelect: false
    )
    try await fixture.open(history: [
      .text(id: "start", author: .learner, text: "Start", failed: false),
      .question(id: first.id, content: first, answer: nil, reveal: nil),
      .question(id: second.id, content: second, answer: nil, reveal: nil,
                tag: check ? TeachingTag(nodeID: "node", kind: .check) : nil),
    ])
    try await fixture.settle("First card must lay out") {
      fixture.descendants(of: WKWebView.self).count == 4
    }
    let old = Set(fixture.descendants(of: WKWebView.self).map(ObjectIdentifier.init))
    fixture.sink.yield(.saved(revision: 1, item: .question(
      id: first.id, content: first, answer: .skipped, reveal: nil
    )))
    try await fixture.wait("Authoritative answer must advance the pending card") {
      SessionReadingContent(entries: fixture.model.entries, progress: "").pending?.id.value
        == "second"
    }
    if check {
      let card = try #require(SessionReadingContent(entries: fixture.model.entries, progress: "")
        .pending)
      #expect(card.needsReveal)
      // The native invitation has no fragments to wait for. Reveal uses its own ready gate.
      card.reveal()
    }
    try await fixture.wait("Sibling fragments must be mounted even while hidden") {
      fixture.descendants(of: WKWebView.self).filter {
        !old.contains(ObjectIdentifier($0))
      }.count == 6
    }
    let webs = fixture.descendants(of: WKWebView.self).filter {
      !old.contains(ObjectIdentifier($0))
    }
    let insertion = ContinuousClock.now
    var sawPartial = false
    var finalOpacity: [Float] = []
    for ms in [0, 50, 100, 150, 250, 500, 750] {
      let target = insertion + .milliseconds(ms)
      if ContinuousClock.now < target {
        try await Task.sleep(until: target, clock: .continuous)
      }
      fixture.host.layoutSubtreeIfNeeded()
      CATransaction.flush()
      // Capture opacity before the async content probes: readiness only moves forward, so
      // a blank result guarantees it was also blank when this opacity was painted.
      let opacity = webs.map(effectiveOpacity)
      var ready: [Bool] = []
      for web in webs {
        let rendered = try? await web.boundedEvaluateJavaScript(
          "document.querySelector('#content .lesson-markdown') != null"
        ) as? Bool
        ready.append(rendered == true)
      }
      if ready.contains(false) {
        #expect(opacity.allSatisfy { $0 < 0.01 },
                "Native controls and every fragment must wait together, not fade a blank shell")
      }
      if reduced {
        #expect(opacity.allSatisfy { $0 < 0.01 || $0 > 0.99 })
      } else {
        sawPartial = sawPartial || opacity.contains { $0 > 0.01 && $0 < 0.99 }
      }
      finalOpacity = opacity
    }
    #expect(finalOpacity.allSatisfy { $0 > 0.99 })
    if !reduced { #expect(sawPartial, "Ready content must actually fade, not flash in") }
    #expect(!fixture.window.isVisible)
    #expect(!fixture.window.isKeyWindow)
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
}
