import SwiftUI
import WebKit

extension View {
  /// Install on the contents of the page's outer ScrollView, never on a window or text field.
  public func pageEdgeNavigation() -> some View {
    background {
      PageEdgeAnchor()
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

// On macOS 27, a SwiftUI scroll view with a non-scrolling WebKit document doesn't route
// Command-Up/Down to its outer clip view. Handle just those equivalents in the owning page;
// adding a menu shortcut would take it away from active text editors.
private struct PageEdgeAnchor: NSViewRepresentable {
  func makeNSView(context _: Context) -> PageEdgeView { PageEdgeView() }
  func updateNSView(_ view: PageEdgeView, context: Context) {
    view.navigationEnabled = context.environment.isScrollEnabled && context.environment.isEnabled
  }
}

private final class PageEdgeView: NSView {
  var navigationEnabled = false

  override func performKeyEquivalent(with event: NSEvent) -> Bool {
    guard let window, let edge = event.pageEdge(in: window), !isHiddenOrHasHiddenAncestor,
          navigationEnabled, let page = enclosingScrollView, ownsFocus(in: window, page: page)
    else { return false }
    if !event.isARepeat { page.scrollPage(to: edge) }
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
