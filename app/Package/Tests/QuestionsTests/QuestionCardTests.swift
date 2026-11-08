import Testing

@testable import Questions

@MainActor
struct QuestionCardTests {
  let options = [
    CardOption(value: "a", markdown: "A", description: nil),
    CardOption(value: "b", markdown: "B", description: nil),
  ]

  @Test(arguments: [false, true])
  func confidenceAndDontKnow(multi: Bool) {
    let card = QuestionCard(
      id: CardID("q"),
      content: .probe(text: "Q", details: nil, options: options, multiSelect: multi), restored: nil
    )
    #expect(card.canSubmit == false)
    card.toggle("a")
    #expect(
      card.submission()
        == .answer(
          values: ["a"], dontKnow: false, text: nil, other: nil, confidence: 50, thinking: nil,
          thinkingWhileReading: nil
        )
    )
    card.draft.confidenceIndex = 4
    card.draft.thinking = "because"
    if multi { card.toggle("b") }
    card.chooseDontKnow()
    #expect(card.draft.selected.isEmpty)
    #expect(
      card.submission()
        == .answer(
          values: [], dontKnow: true, text: nil, other: nil, confidence: nil, thinking: "because",
          thinkingWhileReading: nil
        )
    )
    card.chooseDontKnow()
    #expect(card.draft.dontKnow, "choosing the selected row again keeps the existing semantics")
    card.toggle("b")
    #expect(card.draft.dontKnow == false)
    #expect(card.draft.confidenceIndex == 4)
  }

  @Test(arguments: [false, true])
  func otherSelectionPreservesText(multi: Bool) {
    let card = QuestionCard(
      id: CardID("q"), content: .ask(text: "Q", details: nil, options: options, multiSelect: multi),
      restored: nil
    )
    card.toggle("a")
    card.toggleOther()
    card.draft.other = "custom"
    #expect(card.draft.selected == (multi ? ["a"] : []))
    card.toggle("b")
    #expect(card.draft.other == "custom")
    #expect(card.otherSelected == multi)
    if multi {
      card.toggleOther()
      #expect(card.draft.selected == ["a", "b"])
    }
    #expect(
      card.submission()
        == .answer(
          values: multi ? ["a", "b"] : ["b"], dontKnow: false, text: nil, other: nil,
          confidence: nil, thinking: nil, thinkingWhileReading: nil
        )
    )
  }

  /// Upstream `components/question-dock.tsx` 701–706: typing in the inline Other field selects
  /// its row, displacing in single select and beside the options in multi select.
  @Test(arguments: [false, true])
  func typingOtherSelectsIt(multi: Bool) {
    let card = QuestionCard(
      id: CardID("q"), content: .ask(text: "Q", details: nil, options: options, multiSelect: multi),
      restored: nil
    )
    card.toggle("a")
    card.editOther("mine")
    card.editOther("mine too")
    #expect(card.otherSelected, "typing again never deselects Other")
    #expect(card.draft.selected == (multi ? ["a"] : []))
    #expect(card.submission() == .answer(
      values: multi ? ["a"] : [], dontKnow: false, text: nil, other: "mine too",
      confidence: nil, thinking: nil, thinkingWhileReading: nil
    ))
  }

  @Test func recallHasNoLocalGradeAndRestoreLocks() {
    let card = QuestionCard(
      id: CardID("r"), content: .recall(text: "Q", details: nil), restored: nil
    )
    card.draft.text = "  answer  "
    card.draft.thinkingWhileReading = "reading"
    #expect(card.canSubmit)
    #expect(
      card.submission()
        == .answer(
          values: [], dontKnow: false, text: "answer", other: nil, confidence: nil, thinking: nil,
          thinkingWhileReading: "reading"
        )
    )
    card.markSubmitting()
    #expect(card.canSubmit == false)
    card.restore(nil)
    #expect(card.draft.text == "  answer  ")
    card.submissionFailed("retry")
    #expect(card.canSubmit)
    card.restore(.recall(answer: "answer", committed: "commitment", thinking: nil))
    #expect(card.canSubmit == false)
    #expect(card.submissionPending == false)
  }

  @Test func skippedNeverReveals() {
    let card = QuestionCard(
      id: CardID("q"),
      content: .probe(text: "Q", details: nil, options: options, multiSelect: false),
      restored: .skipped
    )
    card.toggle("a")
    #expect(card.result == .skipped)
    #expect(card.draft.selected.isEmpty)
    #expect(card.canSubmit == false)
  }

  @Test func askTextAndOptionOrder() {
    let text = QuestionCard(
      id: CardID("q"), content: .ask(text: "Q", details: nil, options: [], multiSelect: false),
      restored: nil
    )
    text.draft.text = "choice"
    #expect(text.canSubmit)
    #expect(
      text.submission()
        == .answer(
          values: [], dontKnow: false, text: "choice", other: nil, confidence: nil, thinking: nil,
          thinkingWhileReading: nil
        )
    )
    let multi = QuestionCard(
      id: CardID("m"),
      content: .probe(text: "Q", details: nil, options: options, multiSelect: true), restored: nil
    )
    multi.toggle("b")
    multi.toggle("a")
    #expect(
      multi.submission()
        == .answer(
          values: ["a", "b"], dontKnow: false, text: nil, other: nil, confidence: 50, thinking: nil,
          thinkingWhileReading: nil
        )
    )
  }
}
