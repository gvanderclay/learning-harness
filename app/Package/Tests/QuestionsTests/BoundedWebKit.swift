import Foundation
import WebKit

@testable import Questions

// Offscreen WebKit waits that always end. A page load or a script completion is a callback
// WebKit may never deliver (a lost navigation callback, a web content process that died, a
// timer that a hidden page never fires). Each wait settles exactly once: on WebKit's answer,
// at a native deadline, or when the test is cancelled; a later answer is ignored.
// The test targets share no support module, so SessionTests/BoundedWebKit.swift repeats the
// declarations from WebKitWaitFailed through the WKWebView extension verbatim; only
// OffscreenWebPage (which needs Questions) is unique to this file. Change both.

struct WebKitWaitFailed: Error, CustomStringConvertible {
  let description: String
}

/// Carries a WebKit result across the continuation; it is created and read on the main actor.
struct WebKitValue: @unchecked Sendable {
  let value: Any?
}

@MainActor
final class WebKitWait {
  private var continuation: CheckedContinuation<WebKitValue, any Error>?
  private var deadline: Task<Void, Never>?

  fileprivate func begin(
    _ continuation: CheckedContinuation<WebKitValue, any Error>, _ what: String, within: Duration
  ) {
    self.continuation = continuation
    if Task.isCancelled { return settle(.failure(CancellationError())) }
    deadline = Task { [weak self] in
      try? await Task.sleep(for: within)
      guard !Task.isCancelled else { return }
      self?.settle(.failure(WebKitWaitFailed(description: "\(what) did not finish in \(within)")))
    }
  }

  func settle(_ result: Result<WebKitValue, any Error>) {
    guard let continuation else { return }
    self.continuation = nil
    deadline?.cancel()
    deadline = nil
    continuation.resume(with: result)
  }
}

/// Starts WebKit work that reports through `wait`, and returns its value or throws on its
/// error, the deadline or cancellation, whichever comes first.
@MainActor
func waitForWebKit(
  _ what: String, within limit: Duration = .seconds(20), _ start: (WebKitWait) -> Void
) async throws -> Any? {
  let wait = WebKitWait()
  let result = try await withTaskCancellationHandler {
    try await withCheckedThrowingContinuation { continuation in
      wait.begin(continuation, what, within: limit)
      start(wait)
    }
  } onCancel: {
    Task { @MainActor in wait.settle(.failure(CancellationError())) }
  }
  return result.value
}

extension WKWebView {
  /// `callAsyncJavaScript` with a native deadline: the script's own timers cannot bound it.
  func boundedJavaScript(
    _ script: String, arguments: [String: Any] = [:], in frame: WKFrameInfo? = nil,
    contentWorld: WKContentWorld = .page, within limit: Duration = .seconds(20)
  ) async throws -> Any? {
    try await waitForWebKit("JavaScript", within: limit) { wait in
      callAsyncJavaScript(script, arguments: arguments, in: frame, in: contentWorld) { result in
        MainActor.assumeIsolated {
          wait.settle(result.map { WebKitValue(value: $0 is NSNull ? nil : $0) })
        }
      }
    }
  }

  /// `evaluateJavaScript` with a native deadline.
  func boundedEvaluateJavaScript(
    _ script: String, within limit: Duration = .seconds(20)
  ) async throws -> Any? {
    try await waitForWebKit("JavaScript", within: limit) { wait in
      evaluateJavaScript(script) { value, error in
        MainActor.assumeIsolated {
          wait.settle(error.map { .failure($0) } ?? .success(WebKitValue(value: value)))
        }
      }
    }
  }
}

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
