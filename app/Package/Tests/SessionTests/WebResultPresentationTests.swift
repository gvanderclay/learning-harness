import AppKit
import Connection
import Testing
import WebKit

@testable import Session
@testable import WebKitTestSupport

extension OffscreenReadingTests {
  @Test(.timeLimit(.minutes(1)), arguments: [false, true], [480, 1036])
  func savedWebReadsKeepTheFolderRowAndPlainCappedOutput(dark: Bool, width: Int) async throws {
    let fixture = OffscreenReadingHost()
    defer { fixture.close() }
    fixture.window.setContentSize(NSSize(width: width, height: 800))
    fixture.host.frame.size = NSSize(width: width, height: 800)
    fixture.host.appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
    let delivery = String(
      repeating: "# Page\n**Literal Markdown** <strong>not HTML</strong>\n",
      count: 30
    )
    try await fixture.open(history: [
      .sourceRead(id: "search", source: .init(
        tool: .webSearch, target: "system design", text: "[]"
      )),
      .sourceRead(id: "page", source: .init(
        tool: .webFetch, target: "https://example.com/track", text: delivery,
        title: "System Design Track"
      ))
    ])
    try await fixture.wait("Web reader must exist") {
      !fixture.descendants(of: WKWebView.self).isEmpty
    }
    let web = try #require(fixture.descendants(of: WKWebView.self).first)
    let deadline = ContinuousClock.now + .seconds(8)
    while try await web.boundedEvaluateJavaScript(
      "document.querySelectorAll('pre.lesson-output').length === 2"
    ) as? Bool != true {
      guard ContinuousClock.now < deadline else { throw ConnectionFailure.invalidResponse }
      await Task.yield()
    }
    _ = try await web.boundedEvaluateJavaScript("document.querySelector('summary').click(); null;")
    try await fixture.wait("Web disclosure must reach session-local state") {
      fixture.model.expandedDisclosures.contains("search")
    }
    let result = try #require(try await web.boundedJavaScript("""
    const outputs = [...document.querySelectorAll('pre.lesson-output')];
    const summary = document.querySelector('summary');
    const page = outputs[1];
    return {
      summary: summary.getAttribute('aria-label'),
      folder: Boolean(summary.querySelector('.icon-folder')),
      labels: [...document.querySelectorAll('.lesson-output-head')].map(n => n.textContent),
      text: page.textContent,
      plain: page.children.length === 0,
      cap: getComputedStyle(page).maxHeight,
      clipped: page.scrollHeight > page.clientHeight,
      dark: matchMedia('(prefers-color-scheme: dark)').matches,
      fits: document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1
    };
    """) as? [String: Any])
    #expect(result["summary"] as? String == "Looked on the web · 2 steps")
    #expect(result["folder"] as? Bool == true)
    #expect(result["labels"] as? [String] == [
      "Searched the web for “system design”", "Read System Design Track"
    ])
    #expect(result["text"] as? String == delivery)
    #expect(result["plain"] as? Bool == true)
    #expect(result["cap"] as? String == "256px")
    #expect(result["clipped"] as? Bool == true)
    #expect(result["dark"] as? Bool == dark)
    #expect(result["fits"] as? Bool == true)
    #expect(fixture.window.isVisible == false)
  }
}
