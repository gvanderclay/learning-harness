import AppKit
import Connection
import Testing
import WebKit

@testable import Session

// AppKit window/layout lifecycle is process-global; do not run hidden windows concurrently.
@Suite(.serialized)
@MainActor
struct OffscreenReadingTests {
  @Test(.timeLimit(.minutes(1)), arguments: [false, true])
  func appendFollowsOnlyAtBottom(scrollAway: Bool) async throws {
    let fixture = OffscreenReadingHost()
    defer { fixture.close() }
    try await fixture.open()
    try await fixture.wait("Initial bottom-follow must complete") {
      guard let geometry = fixture.geometries.last else { return false }
      return geometry.contentSize.height > 2000
        && abs(geometry.contentSize.height - geometry.visibleRect.maxY) < 2
    }
    let native = try #require(fixture.descendants(of: NSScrollView.self).first)
    let initial = try #require(fixture.geometries.last)
    #expect(ReadingScrollGeometry.measure(initial).atBottom)
    #expect(initial.contentInsets.top > 0) // Exercise the titlebar-inset regression.
    let readingOffset = initial.contentOffset.y - (scrollAway ? 1000 : 0)
    if scrollAway {
      native.contentView.scroll(to: NSPoint(x: 0, y: readingOffset))
      native.reflectScrolledClipView(native.contentView)
      try await fixture.wait("Native movement must reach SwiftUI geometry") {
        fixture.geometries.last.map { abs($0.contentOffset.y - readingOffset) < 1 } ?? false
      }
    }
    fixture.sink.yield(.started(TurnID("append-turn")))
    try await fixture.wait("Working indicator must shrink the reading viewport") {
      fixture.geometries.last
        .map { $0.containerSize.height < initial.containerSize.height } ?? false
    }
    if scrollAway {
      #expect(abs((fixture.geometries.last?.contentOffset.y ?? 0) - readingOffset) < 1)
    }
    // Same transport path as a saved tutor reply; no replacement view or fake renderer.
    fixture.sink.yield(.saved(revision: 1, item: .text(
      id: "append", author: .tutor, text: OffscreenReadingHost.passages, failed: false
    )))
    try await fixture.wait("Appended reply must increase native content height") {
      fixture.geometries.last
        .map { $0.contentSize.height > initial.contentSize.height + 1000 } ?? false
    }
    let web = try #require(fixture.descendants(of: WKWebView.self).first)
    let sectionCount = try await web
      .evaluateJavaScript("document.querySelectorAll('section').length") as? Int
    #expect(sectionCount == 2)
    // Force pending layout and allow its callbacks before judging the final position.
    fixture.host.layoutSubtreeIfNeeded()
    try await fixture.wait("Native document and reported geometry must agree") {
      guard let geometry = fixture.geometries.last else { return false }
      return abs(native.contentView.bounds.origin.y - geometry.contentOffset.y) < 1
        && abs((native.documentView?.frame.height ?? 0) - geometry.contentSize.height) < 1
    }
    let after = try #require(fixture.geometries.last)
    #expect(ReadingScrollGeometry.measure(after).atBottom == !scrollAway)
    if scrollAway {
      #expect(abs(after.contentOffset.y - readingOffset) < 1)
    } else {
      #expect(abs(after.contentSize.height - after.visibleRect.maxY) < 1)
    }
    fixture.sink.yield(.ended(revision: 1, continuation: nil))
    try await fixture.wait("Working indicator must release viewport space") {
      fixture.geometries.last
        .map { $0.containerSize.height == initial.containerSize.height } ?? false
    }
    if scrollAway {
      #expect(abs((fixture.geometries.last?.contentOffset.y ?? 0) - readingOffset) < 1)
      native.contentView.scroll(to: NSPoint(x: 0, y: after.contentSize.height))
      native.reflectScrolledClipView(native.contentView)
      try await fixture.wait("Return to native bottom") {
        fixture.geometries.last.map { ReadingScrollGeometry.measure($0).atBottom } ?? false
      }
      fixture.sink.yield(.saved(revision: 2, item: .text(
        id: "resumed", author: .tutor, text: OffscreenReadingHost.passages, failed: false
      )))
      try await fixture.wait("Returning to bottom must resume following") {
        guard let geometry = fixture.geometries.last else { return false }
        return geometry.contentSize.height > after.contentSize.height + 1000
          && ReadingScrollGeometry.measure(geometry).atBottom
      }
    }
    #expect(fixture.window.isVisible == false)
    #expect(fixture.window.isKeyWindow == false)
  }

  @Test(.timeLimit(.minutes(1)))
  func growthAboveUnchangedPassagePreservesItsViewportPosition() async throws {
    let fixture = OffscreenReadingHost()
    defer { fixture.close() }
    try await fixture.open(history: [
      .text(id: "above", author: .tutor, text: "Short introduction.", failed: false),
      .text(id: "reading", author: .tutor, text: OffscreenReadingHost.passages, failed: false),
    ])
    try await fixture.wait("Long transcript must reach bottom") {
      guard let g = fixture.geometries.last,
            let native = fixture.descendants(of: NSScrollView.self).first else { return false }
      return g.contentSize.height > 2000 && ReadingScrollGeometry.measure(g).atBottom
        && abs(native.contentView.bounds.origin.y - g.contentOffset.y) < 1
        && abs((native.documentView?.frame.height ?? 0) - g.contentSize.height) < 1
    }
    let native = try #require(fixture.descendants(of: NSScrollView.self).first)
    let web = try #require(fixture.descendants(of: WKWebView.self).first)
    native.contentView.scroll(to: NSPoint(x: 0, y: 1000))
    native.reflectScrolledClipView(native.contentView)
    try await fixture.wait("Reader must navigate into the unchanged section") {
      fixture.geometries.last.map { abs($0.contentOffset.y - 1000) < 1 } ?? false
    }
    let initial = try #require(fixture.geometries.last)
    let before = try #require(try await web.evaluateJavaScript(
      "document.querySelectorAll('section')[1].getBoundingClientRect().top"
    ) as? Double)
    fixture.sink.yield(.saved(revision: 1, item: .text(
      id: "above", author: .tutor,
      text: String(repeating: "An added paragraph above the reading position.\n\n", count: 12),
      failed: false
    )))
    try await fixture.wait("Changed introduction must increase native height") {
      fixture.geometries.last
        .map { $0.contentSize.height > initial.contentSize.height + 100 } ?? false
    }
    let after = try #require(try await web.evaluateJavaScript(
      "document.querySelectorAll('section')[1].getBoundingClientRect().top"
    ) as? Double)
    try #require(after > before + 100)
    let desiredOffset = initial.contentOffset.y + after - before
    try await fixture.wait("Anchor correction must preserve the unchanged passage") {
      fixture.geometries.last.map { abs($0.contentOffset.y - desiredOffset) < 1 } ?? false
    }
    let final = try #require(fixture.geometries.last)
    #expect(ReadingScrollGeometry.measure(final).atBottom == false)
    #expect(abs((after - final.contentOffset.y) - (before - initial.contentOffset.y)) < 1)
    #expect(fixture.window.isVisible == false)
  }

  @Test(.timeLimit(.minutes(1)))
  func productionReaderLaysOutWithoutAVisibleWindow() async throws {
    let fixture = OffscreenReadingHost()
    defer { fixture.close() }
    try await fixture.open()
    try await fixture.wait("Production reader must publish long-content geometry") {
      fixture.geometries.last.map { $0.contentSize.height > 2000 } ?? false
    }
    let web = try #require(fixture.descendants(of: WKWebView.self).first)
    let content = try await web.evaluateJavaScript("document.body.innerText") as? String
    #expect(content?.contains("Passage 32") == true)
    #expect(fixture.window.isVisible == false)
    let geometry = try #require(fixture.geometries.last)
    #expect(geometry.containerSize.height > 500)
  }
}
