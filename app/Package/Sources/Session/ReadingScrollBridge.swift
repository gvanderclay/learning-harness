import AppKit
import SwiftUI

/// Applies the policy's corrections to the native clip view at once.
///
/// A `ScrollPosition` request is applied by SwiftUI later, from work it has already queued, and
/// the app cannot cancel that work. A reader who scrolled in between (a scroll-bar drag, an AX
/// page scroll) was pulled back to the cancelled target, and following resumed at the bottom.
/// A synchronous clip-view move leaves nothing queued, so the reader's later move simply wins.
@MainActor
final class ReadingScrollBridge {
  fileprivate weak var scrollView: NSScrollView?

  enum Outcome: Equatable {
    case applied
    /// The clip view's live offset, which the policy must reconcile as navigation.
    case superseded(Double)
    case unavailable
  }

  /// Moves to a visible-rect offset (the policy's coordinates, which match the clip view's
  /// bounds origin). `decidedAt` is the offset the policy saw when it chose this target: if the
  /// clip view has already left it, the reader moved after that geometry was measured, so the
  /// correction is stale and is dropped; the reader's move reaches the policy as navigation.
  func scroll(to offset: Double, decidedAt: Double? = nil) -> Outcome {
    guard let scrollView else { return .unavailable }
    let clip = scrollView.contentView
    let live = clip.bounds.origin.y
    if let decidedAt, abs(live - decidedAt) >= 0.5 { return .superseded(live) }
    clip.scroll(to: NSPoint(x: clip.bounds.origin.x, y: offset))
    scrollView.reflectScrolledClipView(clip)
    return .applied
  }
}

/// Zero-size marker inside the scroll content that hands its enclosing scroll view to the bridge.
struct ReadingScrollBridgeAnchor: NSViewRepresentable {
  let bridge: ReadingScrollBridge

  func makeNSView(context _: Context) -> AnchorView {
    let view = AnchorView()
    view.bridge = bridge
    return view
  }

  func updateNSView(_ view: AnchorView, context _: Context) {
    view.bridge = bridge
    view.attach()
  }

  final class AnchorView: NSView {
    weak var bridge: ReadingScrollBridge?

    override func viewDidMoveToWindow() {
      super.viewDidMoveToWindow()
      attach()
    }

    func attach() {
      // Cleared on detach, so a correction never goes to a scroll view the reader has left.
      bridge?.scrollView = window == nil ? nil : enclosingScrollView
    }
  }
}
