import AppKit
import Connection
import Testing
import WebKit

@testable import Session
@testable import WebKitTestSupport

// Share the existing suite's serialization: AppKit's window lifecycle is process-global.
extension OffscreenReadingTests {
  @Test(.timeLimit(.minutes(1)), arguments: [false, true])
  func revealFramesFollowOnlyWhileAtBottom(scrollAway: Bool) async throws {
    let fixture = OffscreenReadingHost()
    defer { fixture.close() }
    try await fixture.open()
    try await fixture.settle("Initial long history at bottom") {
      fixture.geometries.last.map {
        $0.contentSize.height > 2000 && abs($0.contentSize.height - $0.visibleRect.maxY) < 1
      } ?? false
    }
    let web = try #require(fixture.descendants(of: WKWebView.self).first)
    // Hidden WebKit suspends rAF. Supply the same finite frame clock with timers and emulate
    // a visible, motion-allowed page, without showing/activating a window or changing macOS.
    _ = try await web.boundedEvaluateJavaScript("""
    window.requestAnimationFrame = fn => setTimeout(() => fn(performance.now()), 17);
    window.cancelAnimationFrame = clearTimeout;
    Object.defineProperty(document, 'visibilityState', {get: () => 'visible'});
    window.matchMedia = () => ({matches: true, addEventListener() {}});
    true;
    """)
    let turn = TurnID("paced-turn")
    fixture.sink.yield(.started(turn))
    fixture.sink.yield(.progress(turn: turn, message: "reply", text: "First.\n\n", replace: false))
    let initialDeadline = ContinuousClock.now + .seconds(8)
    while try await web.boundedEvaluateJavaScript(
      "document.querySelector('section[data-section-id=\"saved:reply\"]')?.textContent.trim() === 'First.'"
    ) as? Bool != true {
      guard ContinuousClock.now < initialDeadline else { throw ConnectionFailure.invalidResponse }
      try await Task.sleep(for: .milliseconds(10))
    }
    try await fixture.settle("Initial streamed section") {
      fixture.model.progress == "First.\n\n" &&
        fixture.geometries.last
        .map { abs($0.contentSize.height - $0.visibleRect.maxY) < 1 } ?? false
    }
    let initial = try #require(fixture.geometries.last)
    let readingOffset = initial.contentOffset.y - (scrollAway ? 1000 : 0)
    if scrollAway {
      try await fixture.scrollNatively(to: readingOffset)
      try await fixture.settle("Reader has left bottom") {
        fixture.geometries.last.map { abs($0.contentOffset.y - readingOffset) < 1 } ?? false
      }
    }
    let start = fixture.geometries.count
    let tail = String(repeating: "Steady output occupies another line of the lesson. ", count: 160)
    fixture.sink.yield(.progress(turn: turn, message: "reply", text: tail, replace: false))
    let deadline = ContinuousClock.now + .seconds(8)
    var complete = false
    while !complete {
      complete = try await web.boundedEvaluateJavaScript(
        "document.querySelector('section[data-section-id=\"saved:reply\"]')?.textContent.includes(" +
          "'Steady output occupies another line of the lesson. '.repeat(160).trim()) ?? false"
      ) as? Bool ?? false
      guard ContinuousClock.now < deadline else { throw ConnectionFailure.invalidResponse }
      if !complete { try await Task.sleep(for: .milliseconds(10)) }
    }
    try await fixture.settle("Every reveal frame has reached native layout") {
      fixture.geometries.last.map {
        $0.contentSize.height > initial.contentSize.height + 500 &&
          (scrollAway ? abs($0.contentOffset.y - readingOffset) < 1 :
            abs($0.contentSize.height - $0.visibleRect.maxY) < 1)
      } ?? false
    }
    let frames = fixture.geometries.dropFirst(start)
    let followedHeights = Set(frames.filter {
      scrollAway ? abs($0.contentOffset.y - readingOffset) < 1 :
        abs($0.contentSize.height - $0.visibleRect.maxY) < 1
    }.map { Int($0.contentSize.height) })
    #expect(followedHeights.count >= 3, "Native followed/held across multiple paced growth frames")
    fixture.sink.yield(.saved(revision: 1, item: .text(
      id: "reply", author: .tutor, text: "First.\n\n" + tail, failed: false
    )))
    fixture.sink.yield(.ended(revision: 1, continuation: nil))
    #expect(!fixture.window.isVisible)
    #expect(!fixture.window.isKeyWindow)
  }
}
