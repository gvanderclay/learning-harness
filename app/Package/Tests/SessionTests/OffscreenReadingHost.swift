import AppKit
import Connection
import ShortcutKit
import SwiftUI
import WebKit

@testable import Session

/// Drives the production view and renderer, never orders a window or sends desktop input.
@MainActor
final class OffscreenReadingHost {
  let window: NSWindow
  let model: SessionModel
  let host: NSHostingView<AnyView>
  let sink: AsyncThrowingStream<SessionUpdate, any Error>.Continuation
  var geometries: [ScrollGeometry] = []
  private var scrollerStyleObservation: NSKeyValueObservation?
  /// Runs inside the geometry callback, so a test can act at an exact point in SwiftUI's update.
  var geometryChanged: ((ScrollGeometry) -> Void)?

  init(
    shortcuts: ShortcutStore = .shared,
    styleMask: NSWindow.StyleMask = [.titled, .fullSizeContentView],
    submit: @escaping @Sendable (SessionID, CommandID, SessionAction) async throws -> Acceptance = {
      _, _, _ in throw ConnectionFailure.invalidResponse
    }
  ) {
    window = NSWindow(
      contentRect: NSRect(x: 0, y: 0, width: 587, height: 1114),
      styleMask: styleMask, backing: .buffered, defer: true
    )
    window.isReleasedWhenClosed = false
    let (stream, sink) = AsyncThrowingStream<SessionUpdate, any Error>.makeStream()
    self.sink = sink
    model = SessionModel(transport: .init(
      watch: { _ in stream },
      submit: submit,
      abort: { _ in }
    ))
    host = NSHostingView(rootView: AnyView(EmptyView()))
    host.frame = NSRect(x: 0, y: 0, width: 587, height: 1114)
    window.contentView = host
    host.rootView = AnyView(
      SessionView(model: model, shortcuts: shortcuts)
        .onScrollGeometryChange(for: ScrollGeometry.self, of: { $0 }) { [weak self] _, next in
          self?.geometries.append(next)
          self?.geometryChanged?(next)
        }
    )
  }

  /// Sets only this host's native reader; never changes the owner's scroll-bar preference.
  /// Call after the session reader mounts: opening a session replaces the initial reader.
  /// SwiftUI reassigns its preferred style during updates, so observe the public property
  /// and reassert the test's style synchronously, before the setter's next layout. A one-shot
  /// assignment silently tested legacy twice on a mouse-configured runner (see app/README.md).
  func setScrollerStyle(_ style: NSScroller.Style) async throws {
    try await wait("Native reader must mount before configuring its scrollers") {
      !descendants(of: NSScrollView.self).isEmpty
    }
    if let scroll = descendants(of: NSScrollView.self).first {
      scrollerStyleObservation = scroll.observe(\.scrollerStyle) { scroll, _ in
        // NSView mutations and their synchronous KVO delivery are main-actor confined.
        MainActor.assumeIsolated {
          if scroll.scrollerStyle != style { scroll.scrollerStyle = style }
        }
      }
      scroll.scrollerStyle = style
    }
    host.layoutSubtreeIfNeeded()
  }

  /// Predicts the page width from AppKit's style-specific metrics, not the observed clip or
  /// web width. A legacy scroller consumes width only while present; an overlay consumes none.
  func expectedReadingWidth(scrollerStyle: NSScroller.Style) -> CGFloat? {
    guard let scroll = descendants(of: NSScrollView.self).first else { return nil }
    let vertical = scroll.hasVerticalScroller && scroll.verticalScroller?.isHidden == false
    let viewport = NSScrollView.contentSize(
      forFrameSize: host.bounds.size, horizontalScrollerClass: nil,
      verticalScrollerClass: vertical ? NSScroller.self : nil,
      borderType: .noBorder, controlSize: .regular, scrollerStyle: scrollerStyle
    )
    return min(980, viewport.width - 56)
  }

  func open(
    history: [ConversationItem]? = nil, phase: SessionSnapshot.Phase = .probe,
    lesson: SessionLesson? = nil
  ) async throws {
    let id = SessionID(String(repeating: "a", count: 32))
    sink.yield(.restored(.init(
      id: id, lab: "offscreen-scroll", revision: 0,
      history: history ?? [.text(
        id: "initial",
        author: .tutor,
        text: Self.passages,
        failed: false
      )],
      phase: phase, continuation: nil, lesson: lesson
    )))
    sink.yield(.ended(revision: 0, continuation: nil))
    try await model.open(id)
  }

  func close() {
    scrollerStyleObservation = nil
    model.close()
    sink.finish()
    for web in descendants(of: WKWebView.self) { web.stopLoading() }
    host.rootView = AnyView(EmptyView())
    window.contentView = nil
    window.close()
  }

  /// Moves the clip view the way native scrolling does, after SwiftUI's queued main-queue work.
  /// A programmatic ScrollPosition scroll also queues a main-queue block
  /// (HostingScrollView.updateAnimationTarget) that applies the same target again, so a scroll
  /// that runs before that block is undone. One round trip on the main queue runs every block
  /// already queued. Covered by scrollQueuedBeforeBottomFollowLandsIsKept. The policy's own
  /// corrections now go through ReadingScrollBridge without queuing; the undrained case is
  /// scrollAwayDuringQuestionRemovalShrinkIsKept.
  func scrollNatively(to y: CGFloat) async throws {
    await withCheckedContinuation { continuation in
      DispatchQueue.main.async { continuation.resume() }
    }
    guard let native = descendants(of: NSScrollView.self).first else {
      throw NSError(domain: "OffscreenReadingHost", code: 2, userInfo: [
        NSLocalizedDescriptionKey: "No native scroll view to scroll",
      ])
    }
    native.contentView.scroll(to: NSPoint(x: 0, y: y))
    native.reflectScrolledClipView(native.contentView)
  }

  func descendants<T: NSView>(of type: T.Type) -> [T] {
    func visit(_ view: NSView) -> [T] {
      ((view as? T).map { [$0] } ?? []) + view.subviews.flatMap(visit)
    }
    return host.subviews.flatMap(visit)
  }

  /// Deadline-bounded readiness polling, not a delay used to restore scroll position.
  func wait(_ description: String, until predicate: () -> Bool) async throws {
    let deadline = ContinuousClock.now + .seconds(8)
    while !predicate() {
      try Task.checkCancellation()
      guard ContinuousClock.now < deadline else {
        throw NSError(domain: "OffscreenReadingHost", code: 1, userInfo: [
          NSLocalizedDescriptionKey:
            "\(description); geometry callbacks=\(geometries.count), "
            + "native scrolls=\(descendants(of: NSScrollView.self).count), "
            + "webviews=\(descendants(of: WKWebView.self).count), "
            + "lastGeometry=\(geometries.suffix(4))",
        ])
      }
      host.layoutSubtreeIfNeeded()
      try await Task.sleep(for: .milliseconds(10))
    }
  }

  /// Waits until `predicate` holds and no geometry callback arrives for `quietPolls` polls in a
  /// row. A geometry that only just satisfies the predicate can still have a scroll correction
  /// in flight (an overscroll after a shrink is "at bottom" before the policy's bottom request
  /// lands); a native scroll issued then is undone by that request.
  func settle(
    _ description: String, quietPolls: Int = 5, until predicate: () -> Bool
  ) async throws {
    var seen = -1
    var quiet = 0
    try await wait(description) {
      guard predicate() else {
        quiet = 0
        return false
      }
      if geometries.count == seen { quiet += 1 } else { seen = geometries.count; quiet = 0 }
      return quiet >= quietPolls
    }
  }

  static let passages = (1...32).map {
    "### Passage \($0)\n\nReading marker \($0). "
      + String(repeating: "Independent cache readers share an in-flight result. ", count: 6)
  }.joined(separator: "\n\n")
}

extension OffscreenReadingHost {
  /// SwiftUI builds its accessibility nodes only for an accessibility client. This asks for them
  /// for the test process (the attribute an assistive client sets on an app); call before `open`.
  static func requestAccessibilityTree() {
    _ = NSApplication.shared.perform(
      NSSelectorFromString("accessibilitySetValue:forAttribute:"),
      with: NSNumber(value: true), with: "AXEnhancedUserInterface" as NSString
    )
  }

  /// Finds a SwiftUI accessibility element by label. The hidden window's nodes are reachable
  /// in navigation order, not just as AX children. Resolve it before the moment under test:
  /// SwiftUI rebuilds the tree lazily, and mid-update it can be empty.
  func accessibilityElement(_ label: String) throws -> NSObject {
    func value(_ element: NSObject?, _ accessor: String) -> Any? {
      let selector = NSSelectorFromString(accessor)
      // WebKit's remote nodes need not expose AppKit's NSAccessibility getters. KVC on
      // those nodes raises an Objective-C exception; ask only for supported object getters.
      guard let element, element.responds(to: selector) else { return nil }
      return element.perform(selector)?.takeUnretainedValue()
    }
    func find(_ element: NSObject, depth: Int) -> NSObject? {
      if value(element, "accessibilityLabel") as? String == label { return element }
      guard depth < 12 else { return nil }
      let children = ["accessibilityChildrenInNavigationOrder", "accessibilityChildren"]
        .flatMap { value(element, $0) as? [Any] ?? [] }.compactMap { $0 as? NSObject }
      return children.lazy.compactMap { find($0, depth: depth + 1) }.first
    }
    let node = find(host, depth: 0)
    guard let node, node.responds(to: NSSelectorFromString("accessibilityPerformPress")) else {
      throw NSError(domain: "OffscreenReadingHost", code: 3, userInfo: [
        NSLocalizedDescriptionKey: "No accessibility element labelled \(label); top level: "
          + (host.accessibilityChildrenInNavigationOrder() ?? []).map {
            "\(type(of: $0)):\(value($0 as? NSObject, "accessibilityLabel") ?? "")"
          }.joined(separator: ", "),
      ])
    }
    return node
  }

  /// Sends the scroll area's own accessibility page action, as VoiceOver does.
  /// On the macOS 27.2 SDK SwiftUI's scroll area moves toward the top on
  /// AXScrollDownByPage and toward the bottom on AXScrollUpByPage; callers
  /// check the resulting offset rather than trusting the action's name.
  func performScrollAction(_ action: String) throws {
    guard let native = descendants(of: NSScrollView.self).first,
          (native.value(forKey: "accessibilityActionNames") as? [String])?.contains(action) == true
    else {
      throw NSError(domain: "OffscreenReadingHost", code: 4, userInfo: [
        NSLocalizedDescriptionKey: "The scroll area does not offer \(action)",
      ])
    }
    _ = native.perform(NSSelectorFromString("accessibilityPerformAction:"), with: action)
  }
}
