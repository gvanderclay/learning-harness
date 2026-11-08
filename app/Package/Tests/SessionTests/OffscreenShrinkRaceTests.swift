import AppKit
import Connection
import CoreGraphics
import Testing

@testable import Session

/// A reader who scrolls up while the policy's bottom correction for a shrink is still queued.
/// Removing the answered native question shrinks the column; the first geometry after that sits
/// past the new bottom and the policy issues a bottom correction. The reader's move lands before
/// SwiftUI has finished applying that correction, without the helper's main-queue drain.
/// Before the native correction bridge, clipView and accessibilityScroll were pulled back to the
/// bottom and resumed following in 10 of 10 runs each; native pageUp and the Debug command,
/// which land later, were kept. Unlocked runs retain the native Page Up animation; locked runs
/// apply its destination synchronously on the next main-queue turn and log that coverage limit.
extension OffscreenReadingTests {
  enum ShrinkRaceMove: String, CaseIterable, Sendable {
    /// Raw clip-view movement, as a scroll-bar drag produces.
    case clipView
    /// The native Page Up action when unlocked, or its computed destination when locked.
    /// A synthesized key event is ignored by the hosting scroll view.
    case pageUp
    /// The scroll area's native accessibility page scroll toward the top.
    case accessibilityScroll
    /// The Debug build's accessibility-only "Scroll up a page" command (decisions.md §13).
    case debugScrollCommand
  }

  enum ShrinkRaceTiming: String, CaseIterable, Sendable {
    /// Inside the test's geometry callback, which runs before the policy's in the same pass,
    /// so the policy decides on a geometry the clip view has already left.
    case inGeometryCallback
    /// As inGeometryCallback, then the viewport grows 100 pt and lays out before SwiftUI samples
    /// the move, so the policy's next geometry is a resize (Codex review of 51692ea: the reader
    /// was pulled from 3625 to 4534 and following resumed).
    case inGeometryCallbackThenResize
    /// The next main-queue turn after that callback, as an event would arrive.
    case nextMainQueueTurn
  }

  /// Page Up and the Debug command arrive on the next main-queue turn, as their native actions
  /// would; the Debug command is dropped when issued inside SwiftUI's geometry callback.
  nonisolated static let shrinkRaceCases: [(ShrinkRaceMove, ShrinkRaceTiming)] = [
    (.clipView, .inGeometryCallback), (.clipView, .inGeometryCallbackThenResize),
    (.clipView, .nextMainQueueTurn),
    (.accessibilityScroll, .inGeometryCallback), (
      .accessibilityScroll,
      .inGeometryCallbackThenResize
    ),
    (.accessibilityScroll, .nextMainQueueTurn),
    (.pageUp, .nextMainQueueTurn), (.debugScrollCommand, .nextMainQueueTurn),
  ]

  @Test(.timeLimit(.minutes(1)), arguments: shrinkRaceCases)
  func scrollAwayDuringQuestionRemovalShrinkIsKept(
    move: ShrinkRaceMove, timing: ShrinkRaceTiming
  ) async throws {
    // This undocumented flag was verified against foreground loginwindow on the locked Mac.
    // Decide before starting the fixture; an action timeout must never select the fallback.
    let sessionIsLocked =
      (CGSessionCopyCurrentDictionary() as? [String: Any])?["CGSSessionScreenIsLocked"] as? Bool
        == true
    if move == .debugScrollCommand { OffscreenReadingHost.requestAccessibilityTree() }
    let fixture = OffscreenReadingHost()
    defer { fixture.close() }
    let question = QuestionPresentation.recall(
      id: QuestionID("shrink-race"), text: "Why share the in-flight request?", details: nil
    )
    try await fixture.open(history: [
      .text(id: "lesson", author: .tutor, text: OffscreenReadingHost.passages, failed: false),
      .question(id: question.id, content: question, answer: nil, reveal: nil),
    ])
    try await fixture.settle("Native question must finish layout at the bottom") {
      fixture.geometries.last.map {
        $0.contentSize.height > 2000 && abs($0.contentSize.height - $0.visibleRect.maxY) < 1
      } ?? false
    }
    let native = try #require(fixture.descendants(of: NSScrollView.self).first)
    let pageUpCommand = move == .debugScrollCommand
      ? try fixture.accessibilityElement("Scroll up a page") : nil
    // Every clip-view position, including ones SwiftUI overwrites before reporting a geometry.
    var clip: [CGFloat] = []
    native.contentView.postsBoundsChangedNotifications = true
    let observer = NotificationCenter.default.addObserver(
      forName: NSView.boundsDidChangeNotification, object: native.contentView, queue: nil
    ) { _ in MainActor.assumeIsolated { clip.append(native.contentView.bounds.origin.y) } }
    defer { NotificationCenter.default.removeObserver(observer) }
    var overscroll: CGFloat?
    var injected: Int?
    var failure: (any Error)?
    fixture.geometryChanged = { geometry in
      guard overscroll == nil, geometry.visibleRect.maxY > geometry.contentSize.height + 1
      else { return }
      overscroll = geometry.contentOffset.y
      let act = {
        injected = clip.count
        do {
          switch move {
          case .clipView:
            native.contentView.scroll(to: NSPoint(x: 0, y: geometry.contentOffset.y - 1000))
            native.reflectScrolledClipView(native.contentView)
          case .pageUp:
            if sessionIsLocked {
              let diagnostic =
                "OffscreenShrinkRaceTests: session locked; using computed Page Up destination; "
                  + "AppKit animated paging is not covered in this run.\n"
              FileHandle.standardError.write(Data(diagnostic.utf8))
              // Match Page Up's viewport minus both insets and retained page overlap.
              // A native-action probe verified that an 80 pt bottom inset reduces travel
              // by 80 pt under both legacy and overlay scroller styles.
              let bounds = native.contentView.bounds
              let page = bounds.height - native.contentInsets.top - native.contentInsets.bottom
                - native.verticalPageScroll
              native.contentView.scroll(to: NSPoint(x: bounds.minX, y: bounds.minY - page))
              native.reflectScrolledClipView(native.contentView)
            } else {
              native.pageUp(nil)
            }
          case .accessibilityScroll: try fixture.performScrollAction("AXScrollDownByPage")
          case .debugScrollCommand:
            _ = pageUpCommand?.perform(NSSelectorFromString("accessibilityPerformPress"))
          }
        } catch { failure = error }
      }
      switch timing {
      case .inGeometryCallback: act()
      case .inGeometryCallbackThenResize:
        act()
        fixture.host.frame.size.height += 100
        fixture.host.layoutSubtreeIfNeeded()
      case .nextMainQueueTurn: DispatchQueue.main.async { act() }
      }
    }
    let card = try #require(SessionReadingContent(entries: fixture.model.entries, progress: "")
      .pending)
    card.markSubmitting()
    fixture.sink.yield(.saved(revision: 1, item: .question(
      id: question.id, content: question,
      answer: .recall(text: "So callers share one fetch.", thinking: nil, readingThinking: nil),
      reveal: .recall(committedAnswer: "Share the work for the same key.")
    )))
    try await fixture.wait("Question removal must overscroll and the move must be sent") {
      injected != nil
    }
    if let failure { throw failure }
    let start = try #require(overscroll)
    let first = try #require(injected)
    // The move happened: the clip view went at least a third of a page above the overscroll.
    try await fixture.wait("The reader's move must reach the clip view") {
      clip[first...].contains { $0 < start - 300 }
    }
    // Now let every queued correction run, then judge against where the reader went.
    try await fixture.settle("Queued work must finish") { true }
    let landed = try #require(clip[first...].min())
    let trail = {
      "clip \(clip[first...]) geometry \(fixture.geometries.suffix(10).map(\.contentOffset.y))" }
    let settled = try #require(fixture.geometries.last)
    #expect(
      abs(settled.contentOffset.y - landed) < 1,
      "Reader was moved after navigating: \(trail())"
    )
    // Following stays suspended through later growth.
    fixture.sink.yield(.started(TurnID("race-reply")))
    fixture.sink.yield(.saved(revision: 2, item: .text(
      id: "race-reply", author: .tutor, text: OffscreenReadingHost.passages, failed: false
    )))
    try await fixture.wait("The reply must grow the column") {
      fixture.geometries.last.map {
        $0.contentSize.height > settled.contentSize.height + 1000
      } ?? false
    }
    try await fixture.settle("Growth must finish") { true }
    let grown = try #require(fixture.geometries.last)
    #expect(abs(grown.contentOffset.y - landed) < 1, "Growth moved the reader: \(trail())")
    #expect(ReadingScrollGeometry.measure(grown).atBottom == false)
    #expect(fixture.window.isVisible == false)
  }
}
