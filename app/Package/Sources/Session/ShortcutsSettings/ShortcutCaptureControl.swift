import SwiftUI

/// SwiftUI draws the recorder; this small view is its only first responder.
struct ShortcutCaptureControl: NSViewRepresentable {
  let onCapture: (ShortcutCaptureView.Input) -> Void
  let onFocus: (Bool) -> Void
  let onTab: (Bool) -> Void
  let onWindowBlur: () -> Void

  func makeNSView(context _: Context) -> ShortcutCaptureView {
    let view = ShortcutCaptureView()
    view.setAccessibilityElement(true)
    view.setAccessibilityRole(.button)
    view.setAccessibilityLabel("Record a new shortcut")
    return view
  }

  func updateNSView(_ view: ShortcutCaptureView, context _: Context) {
    view.onCapture = onCapture
    view.onFocus = onFocus
    view.onTab = onTab
    view.onWindowBlur = onWindowBlur
  }

  static func dismantleNSView(_ view: ShortcutCaptureView, coordinator _: ()) {
    view.invalidate()
  }
}
