import ShortcutKit
import SwiftUI
import WebKit

struct ChoicesWebView: NSViewRepresentable {
  let card: QuestionCard
  let draft: CardDraft
  let otherSelected: Bool
  let secondary: String
  let bridge: ChoicesCoordinator
  let disabled: Bool
  let shortcuts: ShortcutStore
  // Like the draft above, this value makes preference changes update the representable.
  let submitChords: [ShortcutChord]
  @Binding var height: CGFloat
  let onReady: @MainActor () -> Void
  let onSubmit: @MainActor () -> Void

  func makeCoordinator() -> ChoicesCoordinator { bridge }

  func makeNSView(context: Context) -> WKWebView {
    let config = WKWebViewConfiguration()
    config.websiteDataStore = .nonPersistent()
    config.preferences.tabFocusesLinks = true
    config.userContentController.add(bridge, name: "choicesInput")
    config.userContentController.add(bridge, name: "choicesHeight")
    let view = ScrollForwardingWebView(frame: .zero, configuration: config)
    view.underPageBackgroundColor = .textBackgroundColor
    view.navigationDelegate = bridge
    bridge.update(card: card, view: view, disabled: disabled, height: $height,
                  secondary: secondary, shortcuts: shortcuts, onReady: onReady, onSubmit: onSubmit)
    view.loadFileURL(LessonCoordinator.document, allowingReadAccessTo: LessonCoordinator.directory)
    return view
  }

  func updateNSView(_ view: WKWebView, context: Context) {
    bridge.update(card: card, view: view, disabled: disabled, height: $height,
                  secondary: secondary, shortcuts: shortcuts, onReady: onReady, onSubmit: onSubmit)
  }

  static func dismantleNSView(_ view: WKWebView, coordinator: ChoicesCoordinator) {
    coordinator.cancel(view)
    view.stopLoading()
    view.navigationDelegate = nil
    for name in ["choicesInput", "choicesHeight"] {
      view.configuration.userContentController.removeScriptMessageHandler(forName: name)
    }
  }
}
