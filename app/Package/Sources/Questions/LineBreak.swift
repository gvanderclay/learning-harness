import SwiftUI

/// Shift-Return in a vertical SwiftUI `TextField` on macOS reaches the field as a plain Return:
/// it ends editing and selects the text, so the next keystroke replaces it. Fields that promise
/// Shift-Return as a new line handle it themselves with this.
public enum LineBreak {
  /// Edit AppKit synchronously: writing only the binding lets the next key overwrite the
  /// newline before SwiftUI has copied it into the field editor. AppKit notifies the binding
  /// and preserves its native caret, selection replacement and undo behavior.
  @MainActor
  public static func insert(in editor: NSTextView) -> KeyPress.Result {
    guard !editor.hasMarkedText() else { return .ignored }
    editor.insertNewlineIgnoringFieldEditor(nil)
    return .handled
  }
}

extension View {
  /// Makes Shift-Return insert a new line directly in a vertical `TextField`'s editor.
  /// AppKit updates the supplied text/selection bindings through the field editor's delegate.
  /// Plain Return and excluded modifier combinations keep the field's own behavior.
  public func shiftReturnInsertsLineBreak(
    _: Binding<String>, selection _: Binding<TextSelection?>,
    excluding modifiers: EventModifiers = []
  ) -> some View {
    modifier(ShiftReturnLineBreak(excludedModifiers: modifiers))
  }
}

private struct ShiftReturnLineBreak: ViewModifier {
  let excludedModifiers: EventModifiers
  // Resolve the editor in this field's window, including unshown windows in key tests.
  // NSApp.keyWindow/currentEvent can belong to another window (or be nil).
  @State private var anchor = NSView(frame: .zero)

  func body(content: Content) -> some View {
    content
      .background {
        LineBreakWindowAnchor(view: anchor)
          .frame(width: 0, height: 0)
          .allowsHitTesting(false)
          .accessibilityHidden(true)
      }
      .onKeyPress(.return, phases: [.down, .repeat]) { press in
        guard press.modifiers.contains(.shift), press.modifiers.isDisjoint(with: excludedModifiers),
              let editor = anchor.window?.firstResponder as? NSTextView,
              editor.isFieldEditor else { return .ignored }
        return LineBreak.insert(in: editor)
      }
  }
}

private struct LineBreakWindowAnchor: NSViewRepresentable {
  let view: NSView

  func makeNSView(context: Context) -> NSView { view }
  func updateNSView(_ nsView: NSView, context: Context) {}
}
