import AppKit
import ShortcutKit

/// Participates in AppKit's ordinary window key-equivalent search, not its global event stream.
final class ShortcutCaptureView: NSView {
  enum Input: Equatable {
    case chord(ShortcutChord)
    case unsupported
    case modifiers([String])
    case cancel
    case clear
  }

  var onCapture: ((Input) -> Void)?
  var onFocus: ((Bool) -> Void)?
  var onTab: ((Bool) -> Void)?
  var onWindowBlur: (() -> Void)?

  override var acceptsFirstResponder: Bool { onCapture != nil }

  private var hasFocus: Bool {
    window?.firstResponder === self && !isHiddenOrHasHiddenAncestor
  }

  override func viewWillMove(toWindow window: NSWindow?) {
    stopObservingWindow()
    super.viewWillMove(toWindow: window)
  }

  override func viewDidMoveToWindow() {
    super.viewDidMoveToWindow()
    guard let window else { return }
    NotificationCenter.default.addObserver(
      self, selector: #selector(windowDidResignKey),
      name: NSWindow.didResignKeyNotification, object: window
    )
    // Do not take AppKit focus while SwiftUI is mounting/updating the representable.
    DispatchQueue.main.async { [weak self, weak window] in
      guard let self, let window, self.window === window, self.acceptsFirstResponder,
            !self.isHiddenOrHasHiddenAncestor
      else { return }
      window.makeFirstResponder(self)
    }
  }

  func invalidate() {
    onCapture = nil
    onFocus = nil
    onTab = nil
    onWindowBlur = nil
    stopObservingWindow()
  }

  private func stopObservingWindow() {
    if let window {
      NotificationCenter.default.removeObserver(
        self, name: NSWindow.didResignKeyNotification, object: window
      )
    }
  }

  @objc private func windowDidResignKey() {
    onWindowBlur?()
  }

  override func becomeFirstResponder() -> Bool {
    guard super.becomeFirstResponder() else { return false }
    publishFocus()
    return true
  }

  override func resignFirstResponder() -> Bool {
    guard super.resignFirstResponder() else { return false }
    publishFocus()
    return true
  }

  private func publishFocus() {
    // AppKit hasn't set window.firstResponder yet inside become/resign.
    DispatchQueue.main.async { [weak self] in
      guard let self else { return }
      self.onFocus?(self.hasFocus)
    }
  }

  override func mouseDown(with event: NSEvent) {
    guard let window, acceptsFirstResponder else {
      super.mouseDown(with: event)
      return
    }
    window.makeFirstResponder(self)
  }

  override func accessibilityPerformPress() -> Bool {
    guard let window, acceptsFirstResponder else { return false }
    return window.makeFirstResponder(self)
  }

  override func performKeyEquivalent(with event: NSEvent) -> Bool {
    consume(event) || super.performKeyEquivalent(with: event)
  }

  override func keyDown(with event: NSEvent) {
    if !consume(event) { super.keyDown(with: event) }
  }

  override func flagsChanged(with event: NSEvent) {
    guard hasFocus, window?.isKeyWindow == true, let onCapture else {
      super.flagsChanged(with: event)
      return
    }

    let flags = event.modifierFlags
    let symbols: [(NSEvent.ModifierFlags, String)] = [
      (.control, "⌃"), (.option, "⌥"), (.shift, "⇧"), (.command, "⌘"),
    ]
    onCapture(.modifiers(symbols.compactMap { flags.contains($0.0) ? $0.1 : nil }))
  }

  private func consume(_ event: NSEvent) -> Bool {
    guard event.type == .keyDown, hasFocus, let window, window.isKeyWindow,
          event.windowNumber == window.windowNumber, let onCapture
    else { return false }
    if event.isARepeat { return true }

    // NSView is not an NSTextInputClient and never starts composition. Do not
    // translate an event with no produced characters (e.g. a dead key).
    guard let characters = event.characters, !characters.isEmpty else { return true }
    // AppKit can emit DEL for Backspace, distinct from SwiftUI's .delete equivalent.
    if characters == "\u{7F}",
       event.modifierFlags.intersection([.control, .option, .shift, .command]).isEmpty {
      onCapture(.clear)
      return true
    }
    guard let chord = ShortcutChord(event: event) else {
      onCapture(.unsupported)
      return true
    }

    if !chord.command, !chord.control, !chord.option {
      if chord.key == "tab" {
        onTab?(chord.shift)
        return true
      }
      if !chord.shift {
        switch chord.key {
        case "escape":
          onCapture(.cancel)
          return true
        case "delete", "forwarddelete":
          onCapture(.clear)
          return true
        default: break
        }
      }
    }
    onCapture(.chord(chord))
    return true
  }
}
