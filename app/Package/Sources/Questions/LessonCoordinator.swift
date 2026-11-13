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
  private var onReady: (@MainActor () -> Void)?
  private var renderTask: Task<Void, Never>?
  private var surfaceTask: Task<Void, Never>?
  private var surface: Color.Resolved?

  func update(
    markdown: String, face: LessonFace = .reading, surface: Color.Resolved? = nil,
    height: Binding<CGFloat>, view: WKWebView, onReady: (@MainActor () -> Void)? = nil
  ) {
    let changed = self.markdown != markdown || self.face != face
    let surfaceChanged = self.surface != surface
    self.surface = surface
    self.markdown = markdown
    self.face = face
    self.height = height
    self.onReady = onReady
    view.underPageBackgroundColor = surface.map {
      NSColor(srgbRed: CGFloat($0.red), green: CGFloat($0.green), blue: CGFloat($0.blue), alpha: 1)
    } ?? .textBackgroundColor
    if ready && changed {
      render(view)
    } else if ready && surfaceChanged {
      updateSurface(view)
    }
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
    surfaceTask?.cancel()
    surfaceTask = nil
  }

  private var surfaceCSS: String {
    guard let surface else { return "" }
    return "rgb(\(surface.red * 255), \(surface.green * 255), \(surface.blue * 255))"
  }

  private func updateSurface(_ view: WKWebView) {
    surfaceTask?.cancel()
    let surface = surfaceCSS
    surfaceTask = Task {
      guard !Task.isCancelled else { return }
      _ = try? await view.callAsyncJavaScript(
        "window.setLessonSurface(surface);", arguments: ["surface": surface],
        in: nil, contentWorld: .page
      )
    }
  }

  private func render(_ view: WKWebView) {
    renderTask?.cancel()
    let text = markdown
    let face = face.rawValue
    let surface = surfaceCSS
    renderTask = Task { [weak self] in
      do {
        let value = try await view.callAsyncJavaScript(
          """
          window.renderLesson(text, face);
          window.setLessonSurface(surface);
          await document.fonts.ready;
          return window.measureLesson();
          """,
          arguments: ["text": text, "face": face, "surface": surface], in: nil, contentWorld: .page
        )
        guard !Task.isCancelled, let number = value as? Double, number.isFinite else { return }
        self?.height?.wrappedValue = max(24, number)
        self?.onReady?()
      } catch {
        guard !Task.isCancelled else { return }
        self?.height?.wrappedValue = 80
      }
    }
  }
}
