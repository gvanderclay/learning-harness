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
}
