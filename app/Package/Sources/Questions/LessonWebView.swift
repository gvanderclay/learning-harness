import SwiftUI
import WebKit

struct LessonWebView: NSViewRepresentable {
  let markdown: String
  let face: LessonFace
  let surface: Color.Resolved?
  @Binding var height: CGFloat
  var onReady: (@MainActor () -> Void)? = nil

  func makeCoordinator() -> LessonCoordinator { LessonCoordinator() }

  func makeNSView(context: Context) -> WKWebView {
    let configuration = WKWebViewConfiguration()
    configuration.websiteDataStore = .nonPersistent()
    configuration.userContentController.add(context.coordinator, name: "lessonHeight")
    let view = ScrollForwardingWebView(frame: .zero, configuration: configuration)
    view.isReadOnlyDocument = true
    view.underPageBackgroundColor = .textBackgroundColor
    view.navigationDelegate = context.coordinator
    context.coordinator.update(
      markdown: markdown,
      face: face,
      surface: surface,
      height: $height,
      view: view,
      onReady: onReady
    )
    view.loadFileURL(LessonCoordinator.document, allowingReadAccessTo: LessonCoordinator.directory)
    return view
  }

  func updateNSView(_ view: WKWebView, context: Context) {
    context.coordinator.update(
      markdown: markdown,
      face: face,
      surface: surface,
      height: $height,
      view: view,
      onReady: onReady
    )
  }

  static func dismantleNSView(_ view: WKWebView, coordinator: LessonCoordinator) {
    coordinator.cancel()
    view.stopLoading()
    view.navigationDelegate = nil
    view.configuration.userContentController.removeScriptMessageHandler(forName: "lessonHeight")
  }
}
