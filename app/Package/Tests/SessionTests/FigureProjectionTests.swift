import Connection
import Questions
import Testing
@testable import Session

@MainActor
struct FigureProjectionTests {
  @Test func deliveredFigureIsNotMarkdownAndFailureHasNoImageBlock() {
    let content = SessionReadingContent(entries: [
      .init(id: "figure", content: .figure(svg: "<svg/>", notes: "A point.")),
      .init(id: "failed", content: .figure(svg: "", notes: "FAILED: text-only")),
    ], progress: "")
    #expect(content.sections.map(\.id) == ["saved:figure", "saved:failed"])
    #expect(content.sections[0].blocks == [
      .init(.figure, "<svg/>"), .init(.label, "Figure"), .init(.plain, "A point.")
    ])
    #expect(content.sections[1].blocks == [
      .init(.label, "Figure could not be created"), .init(.plain, "FAILED: text-only")
    ])
    #expect(content.pending == nil)
  }
}
