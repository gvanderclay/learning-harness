import SwiftUI
import WebKit

extension View {
  /// Install on the contents of the page's outer ScrollView, never on a window or text field.
  public func pageEdgeNavigation(scrollToBottom: @escaping @MainActor () -> Void) -> some View {
    background {
      PageEdgeAnchor(scrollToBottom: scrollToBottom)
        .frame(width: 0, height: 0)
        .accessibilityHidden(true)
    }
  }
}

extension NSEvent {
  @MainActor func pageEdge(in window: NSWindow) -> VerticalEdge? {
    guard type == .keyDown, windowNumber == window.windowNumber, window.attachedSheet == nil,
          modifierFlags.intersection([.command, .control, .option, .shift]) == .command
    else { return nil }
    switch specialKey {
    case .upArrow: return .top
    case .downArrow: return .bottom
    default: return nil
    }
  }
}

extension NSScrollView {
  /// HostingScrollView doesn't implement the scrollToBeginningOfDocument: responder action.
  /// Move its actual clip view once; include the inset under the window's title bar.
  func scrollPage(to edge: VerticalEdge) {
    guard let documentView else { return }
    let clip = contentView
    let inset = edge == .top ? clip.contentInsets.top : clip.contentInsets.bottom
    var bounds = clip.bounds
    bounds.origin.y = (edge == .top) == documentView.isFlipped
      ? documentView.frame.minY - inset : documentView.frame.maxY + inset - bounds.height
    clip.scroll(to: clip.constrainBoundsRect(bounds).origin)
    reflectScrolledClipView(clip)
  }
}

// On macOS 27, a SwiftUI scroll view with a non-scrolling WebKit document doesn't route
// Command-Up/Down to its outer clip view. Handle just those equivalents in the owning page;
// adding a menu shortcut would take it away from active text editors.
private struct PageEdgeAnchor: NSViewRepresentable {
  var scrollToBottom: @MainActor () -> Void
  func makeNSView(context _: Context) -> PageEdgeView { PageEdgeView() }
  func updateNSView(_ view: PageEdgeView, context: Context) {
    if context.environment.isScrollEnabled, context.environment.isEnabled {
      view.scrollToBottom = scrollToBottom
    } else {
      view.scrollToBottom = nil
    }
  }
}

private final class PageEdgeView: NSView {
  var scrollToBottom: (@MainActor () -> Void)?

  override func performKeyEquivalent(with event: NSEvent) -> Bool {
    guard let window, let edge = event.pageEdge(in: window), !isHiddenOrHasHiddenAncestor,
          let page = enclosingScrollView, ownsFocus(in: window, page: page), let scrollToBottom
    else { return false }
    switch edge {
    case .top: page.scrollPage(to: .top)
    case .bottom: scrollToBottom()
    }
    return true
  }

  private func ownsFocus(in window: NSWindow, page: NSScrollView) -> Bool {
    // A click on noninteractive content can leave the window or its hosting view as responder.
    if window.firstResponder === window { return true }
    guard let focused = window.firstResponder as? NSView,
          focused.isDescendant(of: page) || page.isDescendant(of: focused) else { return false }
    var ancestor: NSView? = focused
    while let view = ancestor {
      if let text = view as? NSTextView, text.isEditable { return false }
      // In particular, never take Command-Up/Down from the single-line HTML Other editor.
      if view is WKWebView { return false }
      ancestor = view.superview
    }
    return true
  }
}
