import Foundation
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

  private func review(_ card: QuestionCard) throws -> LessonBlock {
    let section = try #require(card.documentSection(id: "saved:q"))
    let review = try #require(section.blocks.first)
    #expect(review.kind == .review)
    return review
  }

  @Test func pendingAndSubmittingCardsNeverBecomeSavedHistory() {
    let card = QuestionCard(id: CardID("q"), content: content, restored: nil)
    card.toggle("a")
    #expect(card.documentSection(id: "q") == nil)
    card.markSubmitting()
    #expect(card.documentSection(id: "q") == nil)
    card.submissionFailed("Try again")
    #expect(card.documentSection(id: "q") == nil)
  }

  @Test func gradedResultKeepsAllFieldsAndDisclosureStateInOneReview() throws {
    let card = QuestionCard(id: CardID("q"), content: content, restored: .probe(
      selected: ["b"], dontKnow: false, correct: false, correctValues: ["a"],
      explanation: "Because", confidence: 70, thinking: "My reasoning"
    ))
    card.explanationExpanded = true
    let section = try #require(card.documentSection(id: "saved:q"))
    #expect(section.expanded)
    #expect(section.blocks == [.init(.review, "Probe", children: [
      .init(.markdown, "Question **stem**"), .init(.markdown, "Details"),
      .init(.response, "Your answer", children: [
        .init(.option, "", children: [.init(.markdown, "Alpha")], state: .correct),
        .init(.option, "", children: [.init(.markdown, "Beta")], state: .selectedIncorrect),
        .init(.label, "Confidence 70%"),
        .init(.thinking, "Your thinking", children: [.init(.plain, "My reasoning")]),
      ], state: .incorrect),
      .init(.disclosure, "Why", children: [
        .init(.subheading, "Correct answer"), .init(.markdown, "Alpha", face: .answer),
        .init(.markdown, "Because"),
      ]),
    ])])
  }

  @Test func selectedCorrectAndMissedCorrectOptionsRemainDistinct() throws {
    let card = QuestionCard(id: CardID("q"), content: content, restored: .probe(
      selected: ["a"], dontKnow: false, correct: false, correctValues: ["a", "b"],
      explanation: "Both are needed", confidence: 90, thinking: nil
    ))
    let response = try #require(try review(card).children.first { $0.kind == .response })
    #expect(response.state == .incorrect, "overall correctness comes from the saved result")
    #expect(response.children.filter { $0.kind == .option }.map(\.state)
      == [.selectedCorrect, .correct])
    card.restore(.probe(
      selected: ["a", "b"], dontKnow: false, correct: true, correctValues: ["a", "b"],
      explanation: "Both are needed", confidence: 100, thinking: nil
    ))
    let correct = try #require(try review(card).children.first { $0.kind == .response })
    #expect(correct.state == .correct)
    #expect(correct.children.filter { $0.kind == .option }.map(\.state)
      == [.selectedCorrect, .selectedCorrect])
  }

  @Test func recallRetainsCommittedAnswerWithoutAClientGrade() throws {
    let card = QuestionCard(id: CardID("q"),
                            content: .recall(text: "Explain", details: nil),
                            restored: .recall(
                              answer: "Recall",
                              committed: "Committed",
                              thinking: "Thought",
                              readingThinking: "Before"
                            ))
    let block = try review(card)
    #expect(block.text == "Recall")
    #expect(block.children == [
      .init(.markdown, "Explain"),
      .init(.thinking, "Your thinking while reading", children: [.init(.plain, "Before")]),
      .init(.response, "Your answer", children: [
        .init(.plain, "“Recall”"),
        .init(.thinking, "Your thinking", children: [.init(.plain, "Thought")]),
      ]),
      .init(.disclosure, "Tutor's committed answer",
            children: [.init(.markdown, "Committed")]),
    ])
  }

  @Test func ungradedOptionsDescriptionsOtherAndHistoricalValuesStayUngraded() throws {
    let card = QuestionCard(id: CardID("q"), content: .ask(
      text: "Choose", details: "Details",
      options: [
        .init(value: "a", markdown: "Alpha", description: "Alpha context"),
        .init(value: "b", markdown: "Beta", description: nil)
      ], multiSelect: true
    ), restored: .ask(
      selected: ["b", "unknown"], text: "Free text", other: "My own option", thinking: "Why"
    ))
    let block = try review(card)
    #expect(block.text == "Question")
    let response = try #require(block.children.first { $0.kind == .response })
    #expect(response.state == nil)
    #expect(response.children == [
      .init(.option, "", children: [
        .init(.markdown, "Alpha"), .init(.markdown, "Alpha context")
      ]),
      .init(.option, "", children: [.init(.markdown, "Beta")], state: .selected),
      .init(.option, "", children: [.init(.markdown, "unknown", face: .answer)], state: .selected),
      .init(.plain, "“Free text”"),
      .init(.option, "", children: [.init(.plain, "“My own option”")], state: .selected),
      .init(.thinking, "Your thinking", children: [.init(.plain, "Why")]),
    ])
    #expect(block.children.contains { $0.kind == .disclosure } == false)
  }

  @Test func skipKeepsTheQuestionButRevealsNoKeyOrGrade() throws {
    let card = QuestionCard(id: CardID("q"), content: content, restored: .skipped)
    #expect(try review(card).children == [
      .init(.markdown, "Question **stem**"), .init(.markdown, "Details"), .init(.label, "Skipped")
    ])
  }

  /// Upstream `components/answered-card.tsx` 149–163: "Quotes keep the learner's words" on
  /// Other and typed answers, and the text inside stays exactly as typed.
  @Test func learnerTypedAnswersAreQuotedAndOtherwiseAsTyped() throws {
    let card = QuestionCard(id: CardID("q"), content: .ask(
      text: "Choose", details: nil,
      options: [.init(value: "a", markdown: "Alpha", description: nil)], multiSelect: false
    ), restored: .ask(selected: [], text: nil, other: "Read **the** code\nfirst", thinking: nil))
    let response = try #require(try review(card).children.first { $0.kind == .response })
    #expect(response.children.last == .init(
      .option, "", children: [.init(.plain, "“Read **the** code\nfirst”")], state: .selected
    ))
  }

  /// Upstream `components/answered-card.tsx` 180–182: no option row for "I don't know",
  /// a line saying so instead.
  @Test func dontKnowIsStatedAsTheAnswerWithNoConfidence() throws {
    let card = QuestionCard(id: CardID("q"), content: content, restored: .probe(
      selected: [], dontKnow: true, correct: false, correctValues: ["a"],
      explanation: "Why", confidence: nil, thinking: nil
    ))
    let response = try #require(try review(card).children.first { $0.kind == .response })
    #expect(response.state == .dontKnow)
    #expect(response.children == [
      .init(.option, "", children: [.init(.markdown, "Alpha")], state: .correct),
      .init(.option, "", children: [.init(.markdown, "Beta")]),
      .init(.label, "Answered “I don't know”."),
    ])
  }

  @Test func presentationRoundTripsWithoutChangingStateOrDisclosure() throws {
    let card = QuestionCard(id: CardID("q"), content: content, restored: .probe(
      selected: ["b"], dontKnow: false, correct: false, correctValues: ["a"],
      explanation: "Because", confidence: 70, thinking: "My reasoning"
    ))
    let section = try #require(card.documentSection(id: "saved:q"))
    let decoded = try JSONDecoder().decode(LessonSection.self, from: JSONEncoder().encode(section))
    #expect(decoded == section)
  }
}
