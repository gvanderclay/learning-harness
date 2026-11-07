import Testing

@testable import Questions

struct ConversationLayoutTests {
  @Test func unchangedParagraphWinsOverSectionAndRemovedParagraphFallsBack() {
    let old = ConversationLayout(height: 1000, anchors: [
      .init(id: "section", top: 100, height: 800),
      .init(id: "paragraph", top: 300, height: 100),
    ])
    let next = ConversationLayout(height: 1100, anchors: [
      .init(id: "section", top: 100, height: 900),
      .init(id: "paragraph", top: 400, height: 100),
    ])
    #expect(old.displacement(to: next, at: 350) == 100)
    #expect(old.displacement(to: next, at: 0) == 0)
    #expect(old.displacement(to: next, at: 1050) == 100)
    #expect(old.displacement(to: .init(height: 1100, anchors: [
      .init(id: "section", top: 200, height: 800)
    ]), at: 350) == 100)
    #expect(old.displacement(to: .init(height: 200, anchors: []), at: 350) == 0)
  }

  /// Collapsing a block that contains the viewport top must hold the control the learner
  /// pressed, not the collapsing block, even when the reader was at the document end.
  @Test func keptAnchorWinsOverTheBlockAtTheViewportTop() {
    let old = ConversationLayout(height: 9000, anchors: [
      .init(id: "section", top: 0, height: 9000),
      .init(id: "output", top: 100, height: 8500),
      .init(id: "toggle", top: 8650, height: 20),
    ])
    let next = ConversationLayout(height: 800, anchors: [
      .init(id: "section", top: 0, height: 800),
      .init(id: "output", top: 100, height: 256),
      .init(id: "toggle", top: 406, height: 20),
    ], keep: "toggle")
    #expect(old.displacement(to: next, at: 8200) == -8244)
    #expect(old.displacement(to: next, at: 9000) == -8244)
    #expect(old.displacement(to: next, at: 0) == 0)
    let unknown = ConversationLayout(height: 800, anchors: next.anchors, keep: "gone")
    #expect(old.displacement(to: unknown, at: 8200) == 0)
  }
}
