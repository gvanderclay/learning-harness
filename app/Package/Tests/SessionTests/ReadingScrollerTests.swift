import AppKit
import Connection
import Testing
import WebKit

@testable import Session

extension OffscreenReadingTests {
  @Test(.timeLimit(.minutes(1)), arguments: [480, 1036, 1200],
        [NSScroller.Style.overlay, .legacy])
  func readerUsesNativeViewportWidthInBothScrollerStyles(
    width: Int, scrollerStyle: NSScroller.Style
  ) async throws {
    let fixture = OffscreenReadingHost()
    defer { fixture.close() }
    fixture.window.setContentSize(.init(width: width, height: 800))
    fixture.host.frame.size = .init(width: width, height: 800)
    fixture.host.appearance = NSAppearance(named: .aqua)
    let short = "Independent keys can use independent pending results."
    try await fixture.open(history: [.text(
      id: "passage", author: .tutor, text: short, failed: false
    )])
    try await fixture.wait("Session reader mounts") {
      fixture.descendants(of: WKWebView.self).count == 1
    }
    try await fixture.setScrollerStyle(scrollerStyle)
    let native = try #require(fixture.descendants(of: NSScrollView.self).first)
    let web = try #require(fixture.descendants(of: WKWebView.self).first)

    func checkWidth() throws {
      #expect(native.scrollerStyle == scrollerStyle)
      #expect(abs(native.frame.width - Double(width)) < 1)
      let expected = try #require(fixture.expectedReadingWidth(scrollerStyle: scrollerStyle))
      #expect(abs(web.frame.width - expected) < 1)
      #expect(web.frame.width <= 980)
      let rect = web.convert(web.bounds, to: native.documentView)
      #expect(abs(rect.minX - (native.contentView.bounds.width - web.frame.width) / 2) < 1)
    }

    try await fixture.settle("Short document fits") {
      web.frame.height > 20 && web.frame.height < 200
        && fixture.geometries.last.map { $0.contentSize.height < 400 } == true
    }
    try checkWidth()
    let shortWidth = web.frame.width
    if width == 480 { try saveScrollerRender(fixture, style: scrollerStyle, state: "short") }

    fixture.sink.yield(.saved(revision: 1, item: .text(
      id: "passage", author: .tutor, text: OffscreenReadingHost.passages, failed: false
    )))
    try await fixture.settle("Long document overflows") {
      web.frame.height > 2000
        && fixture.geometries.last.map { $0.contentSize.height > 2000 } == true
    }
    try checkWidth()
    if scrollerStyle == .overlay {
      #expect(web.frame.width == shortWidth, "Overlay scrollers never take reading width")
    }
    if width == 480 { try saveScrollerRender(fixture, style: scrollerStyle, state: "long") }

    fixture.sink.yield(.saved(revision: 2, item: .text(
      id: "passage", author: .tutor, text: short, failed: false
    )))
    try await fixture.settle("Replacement fits again") {
      web.frame.height > 20 && web.frame.height < 200
        && fixture.geometries.last.map { $0.contentSize.height < 400 } == true
    }
    try checkWidth()
    #expect(web.frame.width == shortWidth)
    #expect(fixture.window.isVisible == false && fixture.window.isKeyWindow == false)
  }

  @Test(.timeLimit(.minutes(1)), arguments: [false, true], [NSScroller.Style.overlay, .legacy])
  func pendingQuestionFitsTheMinimumWindowWithEitherScrollerStyle(
    multiSelect: Bool, scrollerStyle: NSScroller.Style
  ) async throws {
    let fixture = OffscreenReadingHost()
    defer { fixture.close() }
    fixture.window.setContentSize(.init(width: 480, height: 420))
    fixture.host.frame.size = .init(width: 480, height: 420)
    let question = QuestionPresentation.probe(
      id: QuestionID("narrow-scrollers"),
      text: "Several callers request the same cache key while its first database request is still pending. What work should they share?",
      details: nil,
      choices: [
        .init(
          value: "shared",
          label: "Share the pending database result with every caller waiting for this cache key."
        ),
        .init(
          value: "separate",
          label: "Start a separate database request for every caller waiting for this cache key."
        )
      ],
      multiSelect: multiSelect
    )
    try await fixture.open(history: [.question(
      id: question.id, content: question, answer: nil, reveal: nil
    )])
    try await fixture.wait("Question reader mounts") {
      fixture.descendants(of: WKWebView.self).count == 4
    }
    try await fixture.setScrollerStyle(scrollerStyle)
    try await fixture.settle("Wrapped stem and choices finish measuring") {
      fixture.descendants(of: WKWebView.self).dropFirst().allSatisfy { $0.frame.height >= 48 }
        && fixture.geometries.last.map { $0.contentSize.height > $0.visibleRect.height } == true
    }
    let native = try #require(fixture.descendants(of: NSScrollView.self).first)
    #expect(native.scrollerStyle == scrollerStyle)
    let expected = try #require(fixture.expectedReadingWidth(scrollerStyle: scrollerStyle))
    let webs = fixture.descendants(of: WKWebView.self)
    #expect(abs(try #require(webs.first).frame.width - expected) < 1)
    for fragment in webs.dropFirst() {
      let rect = fragment.convert(fragment.bounds, to: native.documentView)
      #expect(rect.minX >= 28)
      #expect(rect.maxX <= native.contentView.bounds.width - 28 + 1)
    }
    let document = try #require(native.documentView)
    // The scroller is a sibling of the clip view, not a learner control in the document.
    let controls = fixture.descendants(of: NSControl.self).filter {
      $0.isDescendant(of: document) && !$0.isHiddenOrHasHiddenAncestor
    }
    #expect(controls.isEmpty == false)
    for control in controls {
      let rect = control.convert(control.bounds, to: document)
      #expect(rect.minX >= 0 && rect.maxX <= native.contentView.bounds.width + 1,
              "\(type(of: control)): \(rect)")
    }
    #expect(fixture.window.isVisible == false && fixture.window.isKeyWindow == false)
  }

  private func saveScrollerRender(
    _ fixture: OffscreenReadingHost, style: NSScroller.Style, state: String
  ) throws {
    let bitmap = try #require(fixture.host.bitmapImageRepForCachingDisplay(in: fixture.host.bounds))
    fixture.host.cacheDisplay(in: fixture.host.bounds, to: bitmap)
    let png = try #require(bitmap.representation(using: .png, properties: [:]))
    let directory = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
      .appendingPathComponent("../../../../.scratch/tmp/ui-validation", isDirectory: true)
      .standardizedFileURL
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    try png.write(to: directory.appendingPathComponent(
      "scroller-\(style == .legacy ? "legacy" : "overlay")-480-\(state).png"
    ))
  }
}
