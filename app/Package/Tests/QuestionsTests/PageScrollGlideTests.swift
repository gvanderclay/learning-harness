import AppKit
import SwiftUI
import Testing

@testable import Questions

/// Native `scrollPage` is the code path behind Command-Up/Down on the reading and course pages.
/// These tests drive a disposable hidden scroll view, so they observe the real AppKit bounds
/// animation; no window is ordered, no desktop input is sent and no SwiftUI host is involved.
@Suite(.serialized)
@MainActor
struct PageScrollGlideTests {
  @Test(.timeLimit(.minutes(1)), arguments: [VerticalEdge.top, .bottom])
  func glideCrossesIntermediateNativeBoundsBeforeReachingTheEdge(edge: VerticalEdge) async throws {
    let fixture = ScrollGlideFixture()
    defer { fixture.close() }
    let opposite: VerticalEdge = edge == .top ? .bottom : .top
    fixture.jump(to: opposite)
    let start = fixture.originY
    let target = fixture.origin(at: edge)
    #expect(abs(start - fixture.origin(at: opposite)) < 0.5)

    fixture.scroll.scrollPage(to: edge, reduceMotion: false)
    #expect(
      abs(fixture.originY - start) < 0.5,
      "The animator must not commit the end synchronously"
    )

    try await fixture.wait("\(edge) glide leaves the starting bounds") {
      abs(fixture.originY - start) > 1
    }
    let middle = fixture.originY
    #expect(middle > min(start, target) + 1 && middle < max(start, target) - 1,
            "Native bounds \(middle) must be strictly between \(start) and \(target)")

    try await fixture.wait("\(edge) glide settles at the edge") {
      abs(fixture.originY - target) < 0.5
    }
    await fixture.settleMainQueue()
    #expect(abs(fixture.originY - target) < 0.5)
    #expect(!fixture.window.isVisible && !fixture.window.isKeyWindow)
  }

  @Test(.timeLimit(.minutes(1)))
  func reduceMotionJumpsToEachEdgeWithoutAnimation() async throws {
    let fixture = ScrollGlideFixture()
    defer { fixture.close() }
    fixture.jump(to: .top)

    fixture.scroll.scrollPage(to: .bottom, reduceMotion: true)
    #expect(abs(fixture.originY - fixture.origin(at: .bottom)) < 0.5)
    try await Task.sleep(for: .milliseconds(350))
    #expect(abs(fixture.originY - fixture.origin(at: .bottom)) < 0.5,
            "A reduced-motion jump must not start a delayed glide")

    fixture.scroll.scrollPage(to: .top, reduceMotion: true)
    #expect(abs(fixture.originY - fixture.origin(at: .top)) < 0.5)
    try await Task.sleep(for: .milliseconds(350))
    #expect(abs(fixture.originY - fixture.origin(at: .top)) < 0.5)
  }

  @Test(.timeLimit(.minutes(1)))
  func trackpadTakeoverMidGlideStaysWhereTheReaderLeftIt() async throws {
    let fixture = ScrollGlideFixture()
    defer { fixture.close() }
    fixture.jump(to: .top)
    let bottom = fixture.origin(at: .bottom)
    fixture.scroll.scrollPage(to: .bottom, reduceMotion: false)
    try await fixture.wait("down glide is under way") {
      fixture.originY > bottom / 2 && fixture.originY < bottom - 1
    }
    let beforeTakeover = fixture.originY

    // A scroll wheel event is what a trackpad sends. NSScrollView posts its live-scroll
    // notification while this call is running; the glide must stop at that live position.
    try fixture.scrollWheel(upBy: 120)
    let held = fixture.originY
    #expect(held < beforeTakeover, "The reader's wheel must take over the glide")
    #expect(held > 1)

    // Wait past the original 0.24 s animation and its completion task.
    try await Task.sleep(for: .milliseconds(450))
    await fixture.settleMainQueue()
    #expect(abs(fixture.originY - held) < 0.5,
            "The completed glide must not pull the page back to the requested bottom")
    #expect(fixture.originY < bottom - 100)
    #expect(!fixture.window.isVisible && !fixture.window.isKeyWindow)
  }

  @Test(.timeLimit(.minutes(1)))
  func liveScrollStartStopsTheGlideAtTheReaderPosition() async throws {
    let fixture = ScrollGlideFixture()
    defer { fixture.close() }
    fixture.jump(to: .top)
    let bottom = fixture.origin(at: .bottom)
    fixture.scroll.scrollPage(to: .bottom, reduceMotion: false)
    try await fixture.wait("down glide is under way") {
      fixture.originY > bottom / 2 && fixture.originY < bottom - 1
    }
    let beforeGesture = fixture.originY

    // A continuous gesture's first event posts willStartLiveScrollNotification. A zero delta
    // keeps this event from also posting didLiveScroll, so only the start path is exercised.
    try fixture.scrollWheel(upBy: 0, gesture: .begin)
    let held = fixture.originY
    #expect(abs(held - beforeGesture) < 0.5,
            "The live-scroll start must stop the glide at the reader's position")

    try await Task.sleep(for: .milliseconds(450))
    await fixture.settleMainQueue()
    #expect(abs(fixture.originY - held) < 0.5,
            "The glide must stay at the live-scroll start after its completion time")
    #expect(fixture.originY < bottom - 100)
  }

  @Test(.timeLimit(.minutes(1)))
  func reversingMidGlideRetargetsFromTheLivePosition() async throws {
    let fixture = ScrollGlideFixture()
    defer { fixture.close() }
    fixture.jump(to: .top)
    let bottom = fixture.origin(at: .bottom)
    fixture.scroll.scrollPage(to: .bottom, reduceMotion: false)
    try await fixture.wait("down glide passes the midpoint") {
      fixture.originY > bottom / 2 && fixture.originY < bottom - 1
    }
    let turn = fixture.originY

    fixture.scroll.scrollPage(to: .top, reduceMotion: false)
    #expect(abs(fixture.originY - turn) < 1,
            "A reversed glide must continue from the live bounds, not start over")
    try await fixture.wait("up glide leaves the turning point") {
      fixture.originY < turn - 1
    }
    try await fixture.wait("up glide settles at the top") {
      abs(fixture.originY - fixture.origin(at: .top)) < 0.5
    }
    // The superseded down trip reaches its completion time here. It must not move the page.
    try await Task.sleep(for: .milliseconds(300))
    await fixture.settleMainQueue()
    #expect(abs(fixture.originY - fixture.origin(at: .top)) < 0.5,
            "The superseded down glide must not pull the page back to the bottom")
  }

  @Test(.timeLimit(.minutes(1)))
  func growthDuringAnUninterruptedDownGlideLandsAtTheNewBottom() async throws {
    let fixture = ScrollGlideFixture(documentHeight: 2400)
    defer { fixture.close() }
    fixture.jump(to: .top)
    let oldBottom = fixture.origin(at: .bottom)
    fixture.scroll.scrollPage(to: .bottom, reduceMotion: false)
    fixture.growDocument(to: 3600)
    let newBottom = fixture.origin(at: .bottom)
    #expect(newBottom > oldBottom + 500)

    try await fixture.wait("glide passes through intermediate bounds") {
      fixture.originY > 1 && fixture.originY < oldBottom - 1
    }
    try await fixture.wait("completed glide picks up the grown document's end") {
      abs(fixture.originY - newBottom) < 0.5
    }
    await fixture.settleMainQueue()
    #expect(abs(fixture.originY - newBottom) < 0.5,
            "An uninterrupted Command-Down must reach the new bottom after growth")
  }
}

/// A tall, flipped document in a titled window that is created but never ordered on screen.
/// Its bounds origin is the top when flipped, which makes the expected edge origins explicit.
@MainActor
private final class ScrollGlideFixture {
  let window: NSWindow
  let scroll: NSScrollView
  let document: FlippedDocumentView

  init(width: CGFloat = 320, height: CGFloat = 280, documentHeight: CGFloat = 4000) {
    window = NSWindow(
      contentRect: NSRect(x: 0, y: 0, width: width, height: height),
      styleMask: [.titled], backing: .buffered, defer: true
    )
    window.isReleasedWhenClosed = false
    scroll = NSScrollView(frame: NSRect(x: 0, y: 0, width: width, height: height))
    scroll.hasVerticalScroller = false
    scroll.automaticallyAdjustsContentInsets = false
    scroll.contentInsets = NSEdgeInsets()
    document = FlippedDocumentView(frame: NSRect(x: 0, y: 0, width: width,
                                                 height: documentHeight))
    scroll.documentView = document
    window.contentView = scroll
    window.layoutIfNeeded()
  }

  var originY: CGFloat { scroll.contentView.bounds.minY }

  func origin(at edge: VerticalEdge) -> CGFloat {
    edge == .top ? 0 : document.frame.height - scroll.contentView.bounds.height
  }

  /// Starts each test from a settled edge without leaving another glide active.
  func jump(to edge: VerticalEdge) {
    scroll.scrollPage(to: edge, reduceMotion: true)
    #expect(abs(originY - origin(at: edge)) < 0.5)
  }

  func growDocument(to height: CGFloat) {
    document.frame.size.height = height
    window.layoutIfNeeded()
  }

  enum WheelGesture { case immediate, begin }

  /// Delivers the same live-scroll notification path as a physical wheel, without desktop input.
  /// An `immediate` wheel posts didLiveScroll; a continuous gesture's `begin` phase posts
  /// willStartLiveScroll before its delta is applied.
  func scrollWheel(upBy delta: Int32, gesture: WheelGesture = .immediate) throws {
    let cgEvent = try #require(CGEvent(
      scrollWheelEvent2Source: nil, units: .pixel, wheelCount: 1,
      wheel1: delta, wheel2: 0, wheel3: 0
    ))
    if gesture == .begin {
      cgEvent.setIntegerValueField(.scrollWheelEventIsContinuous, value: 1)
      cgEvent.setIntegerValueField(.scrollWheelEventScrollPhase,
                                   value: Int64(CGScrollPhase.began.rawValue))
    }
    scroll.scrollWheel(with: try #require(NSEvent(cgEvent: cgEvent)))
  }

  func wait(_ description: String, until predicate: () -> Bool) async throws {
    let deadline = ContinuousClock.now + .seconds(3)
    while !predicate() {
      try #require(ContinuousClock.now < deadline, "\(description) did not happen")
      try await Task.sleep(for: .milliseconds(5))
    }
  }

  func settleMainQueue() async {
    await withCheckedContinuation { continuation in
      DispatchQueue.main.async { continuation.resume() }
    }
  }

  func close() {
    // Cancel any glide still running before the window goes away.
    scroll.scrollPage(to: .top, reduceMotion: true)
    window.contentView = nil
    window.close()
  }
}

private final class FlippedDocumentView: NSView {
  override var isFlipped: Bool { true }
}
