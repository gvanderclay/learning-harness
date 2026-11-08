import SwiftUI
import WebKit

@MainActor
final class LessonCoordinator: NSObject, WKNavigationDelegate, WKScriptMessageHandler {
  static let directory = Bundle.module.resourceURL!.appendingPathComponent(
    "Resources", isDirectory: true
  )
  static let document = directory.appendingPathComponent("index.html")
  private var ready = false
  private var markdown = ""
  private var face = LessonFace.reading
  private var height: Binding<CGFloat>?
  private var renderTask: Task<Void, Never>?

  func update(
    markdown: String, face: LessonFace = .reading, height: Binding<CGFloat>, view: WKWebView
  ) {
    let changed = self.markdown != markdown || self.face != face
    self.markdown = markdown
    self.face = face
    self.height = height
    if ready && changed { render(view) }
  }

  func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
    ready = true
    render(webView)
  }

  func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction) async
    -> WKNavigationActionPolicy
  {
    Self.allowsNavigation(to: navigationAction.request.url, type: navigationAction.navigationType)
      ? .allow : .cancel
  }

  static func allowsNavigation(to url: URL?, type: WKNavigationType) -> Bool {
    // WebKit reconstructs the URL without Bundle's base URL. Compare the exact
    // absolute serialization so the bundled page loads without allowing other files.
    type == .other && url?.absoluteString == document.absoluteString
  }

  func userContentController(
    _ userContentController: WKUserContentController, didReceive message: WKScriptMessage
  ) {
    guard let number = message.body as? Double, number.isFinite else { return }
    height?.wrappedValue = max(24, number)
  }

  func cancel() {
    renderTask?.cancel()
    renderTask = nil
  }

  private func render(_ view: WKWebView) {
    renderTask?.cancel()
    let text = markdown
    let face = face.rawValue
    renderTask = Task { [weak self] in
      do {
        let value = try await view.callAsyncJavaScript(
          """
          window.renderLesson(text, face);
          await document.fonts.ready;
          return window.measureLesson();
          """,
          arguments: ["text": text, "face": face], in: nil, contentWorld: .page
        )
        guard !Task.isCancelled, let number = value as? Double, number.isFinite else { return }
        self?.height?.wrappedValue = max(24, number)
      } catch {
        guard !Task.isCancelled else { return }
        self?.height?.wrappedValue = 80
      }
    }
  }
}
