import Foundation
import WebKit

@testable import Questions
@testable import WebKitTestSupport

/// The bundled lesson page in an offscreen web view. Loading settles on finish, on any
/// navigation failure, on the web content process ending, at its deadline or on cancellation.
@MainActor
final class OffscreenWebPage: NSObject, WKNavigationDelegate {
  let view: WKWebView
  private var loading: WebKitWait?
  /// Runs synchronously once a load has been issued and is waiting for WebKit, before any
  /// navigation callback can arrive: a test can act on a load known to be in flight.
  var loadIssued: (() -> Void)?
  /// How a load ends when the web content process ends; the deadline reports differently.
  static let processEnded = "Web content process ended"

  init(width: CGFloat = 600, height: CGFloat = 800) {
    let configuration = WKWebViewConfiguration()
    configuration.websiteDataStore = .nonPersistent()
    view = WKWebView(
      frame: .init(x: 0, y: 0, width: width, height: height), configuration: configuration)
    super.init()
    view.navigationDelegate = self
  }

  func load() async throws {
    defer { loading = nil }
    _ = try await waitForWebKit("Loading the lesson page") { wait in
      loading = wait
      view.loadFileURL(
        LessonCoordinator.document, allowingReadAccessTo: LessonCoordinator.directory)
      loadIssued?()
    }
  }

  /// Runs `script` and returns its object result.
  func run(_ script: String) async throws -> [String: Any] {
    let result = try await view.boundedJavaScript(script)
    guard let values = result as? [String: Any] else {
      throw WebKitWaitFailed(description: "Script returned \(String(describing: result))")
    }
    return values
  }

  func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
    loading?.settle(.success(WebKitValue(value: nil)))
  }

  func webView(
    _ webView: WKWebView, didFail navigation: WKNavigation!, withError error: any Error
  ) {
    loading?.settle(.failure(error))
  }

  func webView(
    _ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!,
    withError error: any Error
  ) {
    loading?.settle(.failure(error))
  }

  func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
    loading?.settle(.failure(WebKitWaitFailed(description: Self.processEnded)))
  }
}
