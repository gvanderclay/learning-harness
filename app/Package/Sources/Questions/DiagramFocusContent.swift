import AppKit
import ShortcutKit

/// Handles the optional equivalent before forwarding to WebKit and the native sheet controls.
final class DiagramFocusContent: NSView {
  private let shortcuts: ShortcutStore
  private let isActiveSheet: () -> Bool
  private let close: () -> Void

  init(shortcuts: ShortcutStore, isActiveSheet: @escaping () -> Bool, close: @escaping () -> Void) {
    self.shortcuts = shortcuts
    self.isActiveSheet = isActiveSheet
    self.close = close
    super.init(frame: .zero)
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError("Use init(shortcuts:isActiveSheet:close:)") }

  override func performKeyEquivalent(with event: NSEvent) -> Bool {
    // Read on dispatch: changing or clearing the alternate takes effect on an
    // already-open sheet. Leave Escape to the existing button/cancel route.
    guard isActiveSheet(), event.type == .keyDown,
          let chord = ShortcutChord(event: event), chord == shortcuts.chord(.closeDiagram)
    else { return super.performKeyEquivalent(with: event) }
    if !event.isARepeat { close() }
    return true
  }
}
