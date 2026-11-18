import AppKit
import WebKit

// Route vertical gestures to the native reading surface using public AppKit APIs.
final class ScrollForwardingWebView: WKWebView {
  /// Installed only for the read-only renderers. Interactive HTML keeps native text navigation.
  var isReadOnlyDocument = false

  override func performKeyEquivalent(with event: NSEvent) -> Bool {
    if isReadOnlyDocument, let window, event.isPageEnd(in: window),
       let focused = window.firstResponder as? NSView, focused.isDescendant(of: self),
       let scroll = enclosingScrollView, let document = scroll.documentView {
      // WebKit claims the equivalent before the hosting page. Scroll its native parent,
      // including any question below the web content, as a one-shot reader navigation.
      let clip = scroll.contentView
      let y = document.isFlipped ? document.frame.maxY - clip.bounds.height : document.frame.minY
      clip.scroll(to: NSPoint(x: clip.bounds.minX, y: y))
      scroll.reflectScrolledClipView(clip)
      return true
    }
    return super.performKeyEquivalent(with: event)
  }

  private var routeToParent: Bool?
  private weak var scrollTarget: NSScrollView?
  private var pendingStart: NSEvent?

  override func viewWillMove(toWindow newWindow: NSWindow?) {
    resetScrollRoute()
    super.viewWillMove(toWindow: newWindow)
  }

  override func scrollWheel(with event: NSEvent) {
    let unphasedWheel = event.phase.isEmpty && event.momentumPhase.isEmpty
    if unphasedWheel || event.phase.contains(.began) || event.phase.contains(.mayBegin) {
      resetScrollRoute()
    }

    defer {
      // Keep the route after finger-up: momentum follows in a separate phase.
      if unphasedWheel || event.phase.contains(.cancelled)
        || event.momentumPhase.contains(.ended) || event.momentumPhase.contains(.cancelled)
      {
        resetScrollRoute()
      }
    }

    if routeToParent == nil {
      let dx = abs(event.scrollingDeltaX)
      let dy = abs(event.scrollingDeltaY)
      if dx == 0 && dy == 0 {
        // Defer a zero-delta start until direction is known, then send it to
        // the same destination as the rest of the gesture.
        if event.phase.contains(.began) || event.phase.contains(.mayBegin) {
          pendingStart = event
        }
        return
      }
      scrollTarget = enclosingScrollView
      routeToParent = dy >= dx && scrollTarget != nil
    }

    if let start = pendingStart {
      pendingStart = nil
      deliver(start)
    }
    deliver(event)
  }

  private func deliver(_ event: NSEvent) {
    if routeToParent == true, let scrollTarget {
      scrollTarget.scrollWheel(with: event)
    } else {
      // Horizontal input, or no native ancestor: retain WebKit behavior.
      super.scrollWheel(with: event)
    }
  }

  private func resetScrollRoute() {
    routeToParent = nil
    scrollTarget = nil
    pendingStart = nil
  }
}
