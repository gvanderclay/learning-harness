import ShortcutKit
import SwiftUI
import WebKit

struct ConversationWebView: NSViewRepresentable {
  var shortcuts: ShortcutStore = .shared
  let sections: [LessonSection]
  var handoffSection: String? = nil
  var handoffReady: (String) -> Void = { _ in }
  @Binding var height: CGFloat
  @Binding var failure: String?
  let retry: Int
  var reviewLater: (String) -> Void = { _ in }
  let disclosureChanged: (String, Bool) -> Void
  let layoutChanged: (ConversationLayout) -> Void

  func makeCoordinator() -> ConversationCoordinator { ConversationCoordinator(shortcuts: shortcuts)
  }

  func makeNSView(context: Context) -> WKWebView {
    let configuration = WKWebViewConfiguration()
    configuration.websiteDataStore = .nonPersistent()
    configuration.userContentController.add(context.coordinator, name: "conversationHeight")
    configuration.userContentController.add(context.coordinator, name: "conversationDisclosure")
    configuration.userContentController.add(context.coordinator, name: "diagramFocus")
    configuration.userContentController.add(context.coordinator, name: "reviewLater")
    let view = ScrollForwardingWebView(frame: .zero, configuration: configuration)
    view.isReadOnlyDocument = true
    view.underPageBackgroundColor = .textBackgroundColor
    view.navigationDelegate = context.coordinator
    updateNSView(view, context: context)
    view.loadFileURL(LessonCoordinator.document, allowingReadAccessTo: LessonCoordinator.directory)
    return view
  }

  func updateNSView(_ view: WKWebView, context: Context) {
    context.coordinator.update(
      sections: sections, height: $height, failure: $failure, retry: retry,
      handoffSection: handoffSection, handoffReady: handoffReady,
      disclosureChanged: disclosureChanged, layoutChanged: layoutChanged, reviewLater: reviewLater,
      view: view
    )
  }

  static func dismantleNSView(_ view: WKWebView, coordinator: ConversationCoordinator) {
    coordinator.cancel()
    view.configuration.userContentController.removeScriptMessageHandler(forName: "reviewLater")
    view.configuration.userContentController.removeScriptMessageHandler(forName: "diagramFocus")
    view.stopLoading()
    view.navigationDelegate = nil
    view.configuration.userContentController
      .removeScriptMessageHandler(forName: "conversationHeight")
    view.configuration.userContentController
      .removeScriptMessageHandler(forName: "conversationDisclosure")
  }
}
