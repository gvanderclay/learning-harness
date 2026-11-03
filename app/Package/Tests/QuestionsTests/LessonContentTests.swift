import Foundation
import Testing
import WebKit

@testable import Questions

@MainActor
private final class TestPage: NSObject, WKNavigationDelegate {
  let view: WKWebView
  private var loaded: CheckedContinuation<Void, any Error>?

  override init() {
    let configuration = WKWebViewConfiguration()
    configuration.websiteDataStore = .nonPersistent()
    view = WKWebView(
      frame: .init(x: 0, y: 0, width: 600, height: 800), configuration: configuration)
    super.init()
    view.navigationDelegate = self
  }

  func load() async throws {
    try await withCheckedThrowingContinuation { continuation in
      loaded = continuation
      view.loadFileURL(
        LessonCoordinator.document, allowingReadAccessTo: LessonCoordinator.directory)
    }
  }

  func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
    loaded?.resume()
    loaded = nil
  }

  func webView(
    _ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!,
    withError error: any Error
  ) {
    loaded?.resume(throwing: error)
    loaded = nil
  }
}

@MainActor
struct LessonContentTests {
  @Test(.timeLimit(.minutes(1)))
  func localWebKitRendersMarkdownAndMathWithoutLoadingUntrustedContent() async throws {
    let page = TestPage()
    try await page.load()
    let source = #"""
      # Heading
      **Bold** and $x^2$.

      $$\frac{1}{2}$$

      \(N + 1\)

      [bad](javascript:alert(1))
      ![remote](https://example.invalid/image.png)
      <script>window.pwned = true</script>
      <iframe src="https://example.invalid"></iframe>
      $\href{javascript:alert(1)}{bad}$
      $\includegraphics{https://example.invalid/leak}$
      """#
    let result = try await page.view.callAsyncJavaScript(
      """
      window.renderLesson(text);
      await document.fonts.ready;
      const content = document.getElementById('content');
      return {
        heading: content.querySelector('h1')?.textContent,
        bold: content.querySelector('strong')?.textContent,
        math: content.querySelectorAll('.katex').length,
        unsafe: content.querySelectorAll('script,iframe,img,a,style,link').length,
        pwned: window.pwned === true,
        local: performance.getEntriesByType('resource').every(r => r.name.startsWith('file:')),
        font: document.fonts.check('12px KaTeX_Main')
      };
      """, arguments: ["text": source], in: nil, contentWorld: .page)
    let values = try #require(result as? [String: Any])
    #expect(values["heading"] as? String == "Heading")
    #expect(values["bold"] as? String == "Bold")
    #expect((values["math"] as? Int ?? 0) >= 3)
    #expect(values["unsafe"] as? Int == 0)
    #expect(values["pwned"] as? Bool == false)
    #expect(values["local"] as? Bool == true)
    #expect(values["font"] as? Bool == true)
    page.view.stopLoading()
  }
}
