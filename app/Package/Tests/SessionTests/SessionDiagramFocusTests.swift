import AppKit
import Connection
import Testing
import WebKit

@testable import Session
@testable import WebKitTestSupport

@MainActor
struct SessionDiagramFocusTests {
  @Test(.timeLimit(.minutes(1)))
  func savedMapAndLessonShareTheExpandAffordanceInTheProductionReader() async throws {
    let fixture = OffscreenReadingHost()
    defer { fixture.close() }
    let map = LearningMap(
      version: 1,
      nodes: (0..<36).map { .init(id: "n\($0)", title: "Landmark \($0)") },
      edges: (0..<35).map { .init(from: "n\($0)", to: "n\($0 + 1)") }
    )
    try await fixture.open(history: [
      .plan(id: "map", map: map),
      .text(id: "lesson", author: .tutor,
            text: "```mermaid\nflowchart LR\nClient --> Cache\n```", failed: false),
    ], phase: .teach)
    try await fixture.wait("Reader web view must attach") {
      fixture.descendants(of: WKWebView.self).isEmpty == false
    }
    let web = try #require(fixture.descendants(of: WKWebView.self).first)
    var labels: [String] = []
    try await fixture.wait("Both diagrams must render") {
      // Native layout readiness is the bounded outer wait; WebKit is inspected below.
      fixture.geometries.last.map { $0.contentSize.height > 1000 } ?? false
    }
    let result = try await web.boundedJavaScript(
      """
      await window.renderConversationDiagrams();
      return [...document.querySelectorAll('section')].map(section => ({
        text: section.textContent,
        label: section.querySelector('.diagram-expand')?.getAttribute('aria-label')
      }));
      """
    )
    let sections = try #require(result as? [[String: Any]])
    #expect(sections.count == 2)
    for section in sections { labels.append(try #require(section["label"] as? String)) }
    #expect(labels == ["Expand diagram", "Expand diagram"])
    #expect((sections[0]["text"] as? String)?.contains("Landmark 35") == true)
    #expect((sections[1]["text"] as? String)?.contains("Cache") == true)
    #expect(fixture.window.isVisible == false)
    #expect(fixture.window.isKeyWindow == false)
  }
}
