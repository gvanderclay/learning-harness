import ShortcutKit
import SwiftUI

public enum LineBreak {
  /// A newline is an AppKit edit, not a write to the draft binding. The editor applies
  /// selection replacement, caret and undo synchronously, before another key can arrive.
  @MainActor
  public static func insert(in editor: NSTextView) -> KeyPress.Result {
    guard !editor.hasMarkedText() else { return .ignored }
    editor.insertNewlineIgnoringFieldEditor(nil)
    return .handled
  }
}

extension View {
  /// Attach directly to a vertical lesson TextField. The field's own key handler is the
  /// focus gate; no app-level Return handler or onSubmit may dispatch the same action.
  /// Leave selection in AppKit: a separate SwiftUI TextSelection binding can restore a
  /// stale caret between repeated edits and the next key.
  public func lessonFieldShortcuts(
    _ shortcuts: ShortcutStore,
    context: ShortcutContext,
    action: ShortcutAction?,
    perform: @escaping @MainActor () -> Void
  ) -> some View {
    modifier(LessonFieldShortcuts(
      shortcuts: shortcuts, context: context, action: action, perform: perform))
  }
}

private struct LessonFieldShortcuts: ViewModifier {
  let shortcuts: ShortcutStore
  let context: ShortcutContext
  let action: ShortcutAction?
  let perform: @MainActor () -> Void
  @Environment(\.isEnabled) private var isEnabled
  // Resolve the editor in this field's own window, including unshown test windows.
  @State private var anchor = NSView(frame: .zero)

  func body(content: Content) -> some View {
    content
      .background {
        FieldWindowAnchor(view: anchor)
          .frame(width: 0, height: 0)
          .allowsHitTesting(false)
          .accessibilityHidden(true)
      }
      .onKeyPress(phases: [.down, .repeat], action: handle)
  }

  private func handle(_ press: KeyPress) -> KeyPress.Result {
    // The focused field must own the active AppKit editor. Yield to its input context
    // before matching any chord, even Return.
    guard isEnabled,
          let editor = anchor.window?.firstResponder as? NSTextView, editor.isFieldEditor,
          let field = editor.delegate as? NSTextField, field.currentEditor() === editor,
          !editor.hasMarkedText(), let chord = ShortcutChord(press: press)
    else { return .ignored }

    if shortcuts.matches(chord, action: .newline, context: context) {
      return LineBreak.insert(in: editor)
    }
    if let action, shortcuts.matches(chord, action: action, context: context) {
      if press.phase == .down { perform() }
      return .handled
    }
    guard chord.key == "return" else { return .ignored }
    // The old goal/form onSubmit left Option- and Control-Return to AppKit's text input.
    // Native answers likewise left Option-Return alone. An explicit binding wins above.
    if !chord.command, !chord.shift {
      if context == .goal, chord.option || chord.control { return .ignored }
      if context == .answer, chord.option, !chord.control { return .ignored }
    }
    // AppKit's unmatched Return can end editing/select the entire draft; the next ordinary
    // keystroke would then replace it. Keep the editor and selection unchanged instead.
    return .handled
  }
}

private struct FieldWindowAnchor: NSViewRepresentable {
  let view: NSView

  func makeNSView(context: Context) -> NSView { view }
  func updateNSView(_ nsView: NSView, context: Context) {}
}
