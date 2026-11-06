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
    let offset = text.distance(from: text.startIndex, to: range.lowerBound)
    text.replaceSubrange(range, with: "\n")
    selection = TextSelection(insertionPoint: text.index(text.startIndex, offsetBy: offset + 1))
  }
}
