import Foundation
import SwiftUI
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
  @Test func navigationAllowsOnlyTheExactBundledDocument() throws {
    let reconstructed = try #require(URL(string: LessonCoordinator.document.absoluteString))
    #expect(LessonCoordinator.allowsNavigation(to: reconstructed, type: .other))
    #expect(LessonCoordinator.allowsNavigation(to: reconstructed, type: .linkActivated) == false)
    let blocked = [
      "https://example.invalid/index.html",
      LessonCoordinator.directory.appendingPathComponent("renderer.js").absoluteString,
      LessonCoordinator.document.absoluteString + "?other",
      LessonCoordinator.document.absoluteString + "#fragment",
    ]
    for address in blocked {
      #expect(LessonCoordinator.allowsNavigation(to: URL(string: address), type: .other) == false)
    }
    #expect(LessonCoordinator.allowsNavigation(to: nil, type: .other) == false)
  }

  @Test(.timeLimit(.minutes(1)))
  func productionCoordinatorLoadsAndRendersBundledDocument() async throws {
    let coordinator = LessonCoordinator()
    let configuration = WKWebViewConfiguration()
    configuration.websiteDataStore = .nonPersistent()
    configuration.userContentController.add(coordinator, name: "lessonHeight")
    let view = WKWebView(
      frame: .init(x: 0, y: 0, width: 600, height: 200), configuration: configuration)
    view.navigationDelegate = coordinator
    var height: CGFloat = 40
    coordinator.update(
      markdown: "# Production renderer", height: Binding(get: { height }, set: { height = $0 }),
      view: view)
    defer {
      coordinator.cancel()
      view.stopLoading()
      view.navigationDelegate = nil
      configuration.userContentController.removeScriptMessageHandler(forName: "lessonHeight")
    }
    view.loadFileURL(LessonCoordinator.document, allowingReadAccessTo: LessonCoordinator.directory)
    let clock = ContinuousClock()
    let deadline = clock.now.advanced(by: .seconds(5))
    var text: String?
    while clock.now < deadline {
      text = try? await view.evaluateJavaScript(
        "document.getElementById('content')?.textContent.trim()") as? String
      if text == "Production renderer", height > 40 { break }
      try await Task.sleep(for: .milliseconds(20))
    }
    #expect(text == "Production renderer")
    #expect(height > 40)
  }

  @Test(.timeLimit(.minutes(1)), arguments: [false, true])
  func lessonHasOpaqueContrastingCanvas(dark: Bool) async throws {
    let page = TestPage()
    page.view.appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
    page.view.underPageBackgroundColor = .textBackgroundColor
    try await page.load()
    let result = try await page.view.callAsyncJavaScript(
      """
      window.renderLesson('Readable lesson');
      const style = getComputedStyle(document.documentElement);
      const channels = color => color.match(/[\\d.]+/g).map(Number);
      const background = channels(style.backgroundColor);
      const foreground = channels(style.color);
      const luminance = rgb => rgb.slice(0, 3).map(c => {
        const v = c / 255;
        return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
      }).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
      const bg = luminance(background), fg = luminance(foreground);
      return {
        opaque: background.length === 3 || background[3] === 1,
        contrast: (Math.max(bg, fg) + 0.05) / (Math.min(bg, fg) + 0.05),
        dark: matchMedia('(prefers-color-scheme: dark)').matches,
        text: document.getElementById('content').textContent.trim()
      };
      """, arguments: [:], in: nil, contentWorld: .page)
    let values = try #require(result as? [String: Any])
    #expect(values["opaque"] as? Bool == true)
    #expect((values["contrast"] as? Double ?? 0) >= 4.5)
    #expect(values["dark"] as? Bool == dark)
    #expect(values["text"] as? String == "Readable lesson")
    page.view.stopLoading()
  }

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
