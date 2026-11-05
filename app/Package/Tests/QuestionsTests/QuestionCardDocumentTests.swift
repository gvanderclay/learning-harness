import Testing

@testable import Questions

@MainActor
struct QuestionCardDocumentTests {
  private let content = CardContent.probe(
    text: "Question **stem**", details: "Details",
    options: [
      .init(value: "a", markdown: "Alpha", description: nil),
      .init(value: "b", markdown: "Beta", description: nil)
    ],
    multiSelect: true
  )

  @Test func pendingAndSubmittingCardsNeverBecomeSavedHistory() {
    let card = QuestionCard(id: CardID("q"), content: content, restored: nil)
    card.toggle("a")
    #expect(card.documentSection(id: "q") == nil)
    card.markSubmitting()
    #expect(card.documentSection(id: "q") == nil)
    card.submissionFailed("Try again")
    #expect(card.documentSection(id: "q") == nil)
  }

  @Test func gradedResultKeepsAllFieldsAndDisclosureState() throws {
    let card = QuestionCard(id: CardID("q"), content: content, restored: .probe(
      selected: ["b"], dontKnow: false, correct: false, correctValues: ["a"],
      explanation: "Because", confidence: 70, thinking: "My reasoning"
    ))
    card.explanationExpanded = true
    let section = try #require(card.documentSection(id: "saved:q"))
    #expect(section.expanded)
    #expect(section.blocks == [
      .init(.markdown, "Question **stem**"), .init(.markdown, "Details"),
      .init(.subheading, "Not correct"), .init(.label, "Your answer"), .init(.markdown, "Beta"),
      .init(.label, "Confidence 70%"), .init(.label, "Your thinking"),
      .init(.markdown, "My reasoning"),
      .init(.disclosure, "Why", children: [
        .init(.subheading, "Correct answer"), .init(.markdown, "Alpha"), .init(
          .markdown,
          "Because"
        ),
      ]),
    ])
  }

  @Test func recallAndUngradedAndSkipKeepSavedInformation() throws {
    let card = QuestionCard(id: CardID("q"), content: content, restored: .recall(
      answer: "Recall", committed: "Committed", thinking: "Thought"
    ))
    let recall = try #require(card.documentSection(id: "q"))
    #expect(recall.blocks.suffix(4) == [
      .init(.markdown, "Recall"), .init(.label, "Your thinking"), .init(.markdown, "Thought"),
      .init(.disclosure, "Tutor's committed answer", children: [.init(.markdown, "Committed")]),
    ])
    card.restore(.ask(
      selected: ["a", "unknown"],
      text: "Free text",
      other: "Other",
      thinking: "Why"
    ))
    let ask = try #require(card.documentSection(id: "q"))
    #expect(ask.blocks.map(\.text) == [
      "Question **stem**", "Details", "Your answer", "Alpha", "unknown", "Free text", "Other",
      "Your thinking",
      "Why",
    ])
    card.restore(.skipped)
    let skipped = try #require(card.documentSection(id: "q"))
    #expect(skipped.blocks == [
      .init(.markdown, "Question **stem**"), .init(.markdown, "Details"), .init(.label, "Skipped"),
    ])
  }

  @Test func dontKnowOmitsAbsentConfidence() throws {
    let card = QuestionCard(id: CardID("q"), content: content, restored: .probe(
      selected: [], dontKnow: true, correct: false, correctValues: ["a"],
      explanation: "Why", confidence: nil, thinking: nil
    ))
    let section = try #require(card.documentSection(id: "q"))
    #expect(section.blocks.map(\.text) == ["Question **stem**", "Details", "I don't know", "Why"])
  }
}
