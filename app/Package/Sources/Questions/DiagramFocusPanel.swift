import AppKit

final class DiagramFocusPanel: NSPanel {
  var dismiss: (() -> Void)?

  override func cancelOperation(_ sender: Any?) {
    dismiss?()
  }
}
