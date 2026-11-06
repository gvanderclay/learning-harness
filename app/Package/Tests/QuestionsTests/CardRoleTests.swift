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
    let review = card(.check, restored: result).documentSection(id: "q")?.blocks.first
    #expect(review?.text == "Check")
    let reading = review?.children.first { $0.kind == .thinking }
    #expect(reading == .init(.thinking, "Your thinking while reading",
                             children: [.init(.markdown, "before")]))
    let response = review?.children.first { $0.kind == .response }
    #expect(response?.children.last == .init(.thinking, "Your thinking",
                                             children: [.init(.markdown, "after")]))
    let without = card(.check, restored: .recall(answer: "A", committed: "Key", thinking: nil))
    #expect(without.documentSection(id: "q")?.blocks.first?.children
      .contains { $0.kind == .thinking } == false)
  }

  @Test func answeredTeacherQuestionsLabelTheirRoleAndLeaveProbeCardsUnchanged() {
    let result = CardResult.recall(answer: "A", committed: "Key", thinking: nil)
    #expect(card(.predict, restored: result).documentSection(id: "q")?.blocks.first?.text
      == "Prediction")
    #expect(card(.check, restored: result).documentSection(id: "q")?.blocks.first?.text
      == "Check")
    #expect(card(.none, restored: result).documentSection(id: "q")?.blocks.first?.text
      == "Recall")
    #expect(card(.check).documentSection(id: "q") == nil, "unanswered cards stay native")
  }
}
