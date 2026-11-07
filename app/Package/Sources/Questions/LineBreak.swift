import SwiftUI

/// Shift-Return in a vertical SwiftUI `TextField` on macOS reaches the field as a plain Return:
/// it ends editing and selects the text, so the next keystroke replaces it. Fields that promise
/// Shift-Return as a new line handle it themselves with this.
public enum LineBreak {
  /// Replaces the selection (or the end, when it is unknown) with a newline and puts the caret
  /// after it.
  public static func insert(into text: inout String, selection: inout TextSelection?) {
    var range = text.endIndex..<text.endIndex
    if case .selection(let current)? = selection?.indices,
       current.lowerBound >= text.startIndex, current.upperBound <= text.endIndex {
      range = current
    }
    // Count from the end: a preceding "\r" can merge with the newline into one CRLF
    // character, but text after a newline never merges with it, so the suffix is stable.
    let suffix = text.distance(from: range.upperBound, to: text.endIndex)
    text.replaceSubrange(range, with: "\n")
    selection = TextSelection(insertionPoint: text.index(text.endIndex, offsetBy: -suffix))
  }
}

extension View {
  /// Makes Shift-Return insert a new line in a vertical `TextField` bound to `text` and
  /// `selection`. Plain Return keeps the field's own behavior (e.g. `onSubmit`).
  public func shiftReturnInsertsLineBreak(
    _ text: Binding<String>, selection: Binding<TextSelection?>
  ) -> some View {
    onKeyPress(.return, phases: [.down, .repeat]) { press in
      guard press.modifiers.contains(.shift) else { return .ignored }
      LineBreak.insert(into: &text.wrappedValue, selection: &selection.wrappedValue)
      return .handled
    }
  }
}
