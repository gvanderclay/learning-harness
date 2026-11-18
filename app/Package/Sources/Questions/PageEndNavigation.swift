import SwiftUI
import WebKit

extension View {
  /// Install on the contents of the page's outer ScrollView, never on a window or text field.
  public func pageEndNavigation(_ scrollToBottom: @escaping @MainActor () -> Void) -> some View {
    background {
      PageEndAnchor(scrollToBottom: scrollToBottom)
        .frame(width: 0, height: 0)
        .accessibilityHidden(true)
    }
  }
}

extension NSEvent {
  @MainActor func isPageEnd(in window: NSWindow) -> Bool {
    type == .keyDown && windowNumber == window.windowNumber && window.attachedSheet == nil
      && modifierFlags.intersection([.command, .control, .option, .shift]) == .command
      && specialKey == .downArrow
  }
}

// On macOS 27, a SwiftUI scroll view with a non-scrolling WebKit document doesn't route
// Command-Down to its outer clip view. Handle just that equivalent in the owning page;
// adding a menu shortcut would take it away from active text editors.
private struct PageEndAnchor: NSViewRepresentable {
  var scrollToBottom: @MainActor () -> Void
  func makeNSView(context _: Context) -> PageEndView { PageEndView() }
  func updateNSView(_ view: PageEndView, context: Context) {
    if context.environment.isScrollEnabled, context.environment.isEnabled {
      view.scrollToBottom = scrollToBottom
    } else {
      view.scrollToBottom = nil
    }
  }
}

private final class PageEndView: NSView {
  var scrollToBottom: (@MainActor () -> Void)?

  override func performKeyEquivalent(with event: NSEvent) -> Bool {
    guard let window, event.isPageEnd(in: window), !isHiddenOrHasHiddenAncestor,
          let page = enclosingScrollView, ownsFocus(in: window, page: page), let scrollToBottom
    else { return false }
    scrollToBottom()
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
      // In particular, never take Command-Down from the single-line HTML Other editor.
      if view is WKWebView { return false }
      ancestor = view.superview
    }
    return true
  }
}
