import Testing

@testable import Questions

@MainActor
struct CardRoleTests {
  private func card(_ role: CardRole, restored: CardResult? = nil) -> QuestionCard {
    QuestionCard(id: CardID("q"), content: .recall(text: "Q", details: nil),
                 restored: restored, role: role)
  }

  @Test func onlyAnUnansweredCheckStartsCollapsedAndRevealStaysLocal() {
    #expect(card(.check).needsReveal)
    #expect(!card(.predict).needsReveal, "predictions arrive open")
    #expect(!card(.none).needsReveal)
    let answered = card(.check, restored: .skipped)
    #expect(!answered.needsReveal)
    let pending = card(.check)
    pending.reveal()
    #expect(!pending.needsReveal)
    #expect(pending.canSubmit == false, "revealing submits nothing")
  }

  @Test func readingThoughtsRideTheCheckSubmissionAndStayAcrossReveal() {
    let check = card(.check)
    check.draft.thinkingWhileReading = "  while reading  "
    check.draft.text = "answer"
    check.reveal()
    guard case .answer(_, _, _, _, _, _, let reading) = check.submission() else {
      Issue.record("expected an answer submission")
      return
    }
    #expect(reading == "while reading")
    check.markSubmitting()
    check.submissionFailed("Not accepted")
    #expect(
      check.draft.thinkingWhileReading == "  while reading  ",
      "a failed send keeps the draft"
    )
  }

  @Test func savedReadingThoughtsAppearBeforeTheAnswerAsTheirOwnChannel() {
    let result = CardResult.recall(
      answer: "A", committed: "Key", thinking: "after", readingThinking: "before"
    )
    let blocks = card(.check, restored: result).documentSection(id: "q")?.blocks ?? []
    let labels = blocks.filter { $0.kind == .label }.map(\.text)
    #expect(labels == ["Check", "Your thinking while reading", "Your thinking"])
    #expect(blocks.contains(.init(.markdown, "before")))
    let without = card(.check, restored: .recall(answer: "A", committed: "Key", thinking: nil))
    let withoutTexts = without.documentSection(id: "q")?.blocks.map { $0.text } ?? []
    let hasReading = withoutTexts.contains("Your thinking while reading")
    #expect(!hasReading)
  }

  @Test func answeredTeacherQuestionsLabelTheirRoleAndLeaveProbeCardsUnchanged() {
    let result = CardResult.recall(answer: "A", committed: "Key", thinking: nil)
    #expect(card(.predict, restored: result).documentSection(id: "q")?.blocks.first
      == .init(.label, "Prediction"))
    #expect(card(.check, restored: result).documentSection(id: "q")?.blocks.first
      == .init(.label, "Check"))
    #expect(card(.none, restored: result).documentSection(id: "q")?.blocks.first
      == .init(.markdown, "Q"))
    #expect(card(.check).documentSection(id: "q") == nil, "unanswered cards stay native")
  }
}
