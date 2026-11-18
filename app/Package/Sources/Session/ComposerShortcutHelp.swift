import ShortcutKit

extension ShortcutStore {
  func composerHelp(_ label: String, action: ShortcutAction = .send) -> String {
    let keys = chord(action).map { " (\($0.display))" } ?? ""
    let newline = action == .send
      ? chord(.newline).map { " \($0.display) inserts a new line." } ?? ""
      : ""
    return "\(label)\(keys).\(newline)"
  }
}
