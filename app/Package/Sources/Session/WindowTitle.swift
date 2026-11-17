import Foundation

/// A window's toolbar title: one line, at most 80 characters, as the saved-goal rule in
/// DESIGN.md. The full text stays in the page and in the accessible name.
public enum WindowTitle {
  public static func bounded(_ text: String) -> String {
    let line = text.split(whereSeparator: \.isWhitespace).joined(separator: " ")
    return line.count > 80 ? String(line.prefix(79)) + "…" : line
  }
}
