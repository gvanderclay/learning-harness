@testable import Connection
import Foundation
import Questions
@testable import Session
import Testing

@MainActor struct ReviewBankTests {
  @Test func enrollmentActionOnlyAppearsOnAnsweredEligibleChoice() throws {
    func projection(_ content: CardContent, _ result: CardResult?, role: CardRole = .none) -> Bool {
      let card = QuestionCard(id: CardID("q"), content: content, restored: result, role: role)
      let reading = SessionReadingContent(entries: [.init(id: "entry", content: .question(card))],
                                          progress: "", allowReview: true)
      return reading.sections.contains { $0.blocks.contains { $0.kind == .reviewLater } }
    }
    let choice = CardContent.probe(text: "Which?", details: nil,
                                   options: [
                                     .init(value: "a", markdown: "A", description: nil),
                                     .init(value: "b", markdown: "B", description: nil)
                                   ], multiSelect: false)
    let graded = CardResult.probe(selected: ["a"], dontKnow: false, correct: false,
                                  correctValues: ["b"], explanation: "Private", confidence: 50,
                                  thinking: nil, readingThinking: nil)
    #expect(projection(choice, graded))
    #expect(projection(choice, graded, role: .check))
    #expect(!projection(choice, graded, role: .predict))
    #expect(!projection(choice, nil))
    #expect(!projection(choice, .skipped))
    #expect(!projection(.recall(text: "Why?", details: nil),
                        .recall(answer: "a", committed: "b", thinking: nil, readingThinking: nil)))
  }

  @Test func pendingAttemptResumesWithoutAnotherStartAndNeverInventsResult() async {
    let pending = Self.pending
    let model = ReviewBankModel(transport: .init(load: {
                                                   .init(items: [Self.item], pending: [pending])
                                                 },
                                                 command: { _ in
                                                   Issue
                                                     .record("Resume should not send another start"); throw ConnectionFailure
                                                     .invalidResponse
                                                 }))
    await model.load()
    await model.start(Self.item)
    #expect(model.active?.id == pending.id)
    #expect(model.card?.id.value == pending.id)
    #expect(model.card?.result == nil)
    #expect(model.nextDue == nil)
  }

  @Test func uncertainSubmissionKeepsExactReceiptAndRevealsOnlyAfterRetry() async {
    let backend = RetryBackend()
    let model = ReviewBankModel(transport: .init(load: { await backend.load() },
                                                 command: { try await backend.command($0) }))
    await model.load()
    await model.start(Self.item)
    await model.submit(.answer(values: ["b"], dontKnow: false, text: nil, other: nil,
                               confidence: 50, thinking: nil, thinkingWhileReading: nil))
    #expect(model.pendingCommand != nil)
    #expect(model.card?.result == nil)
    #expect(model.nextDue == nil)
    await model.retry()
    #expect(model.pendingCommand == nil)
    #expect(model.card?.result != nil)
    #expect(model.nextDue == Self.item.dueAt)
    #expect(await backend.identicalRetries())
  }

  nonisolated static let item = ReviewBank.Item(id: "item", sessionID: SessionID("source"),
                                                questionID: "q", text: "Which?",
                                                dueAt: Date(timeIntervalSince1970: 100), version: 1,
                                                isMistake: true, reviewCount: 0,
                                                suspensionReason: nil)
  nonisolated static let pending = ReviewBank.Pending(id: "fresh", itemID: "item", version: 1,
                                                      question: .probe(id: QuestionID("fresh"),
                                                                       text: "Which?",
                                                                       details: nil,
                                                                       choices: [
                                                                         .init(value: "a",
                                                                               label: "A"),
                                                                         .init(value: "b",
                                                                               label: "B")
                                                                       ],
                                                                       multiSelect: false))

  private actor RetryBackend {
    var submitted: [ReviewBank.Command] = []
    func load() -> ReviewBank.Inbox {
      .init(items: [ReviewBankTests.item],
            pending: submitted.isEmpty ? [ReviewBankTests.pending] : [])
    }
    func command(_ command: ReviewBank.Command) throws -> ReviewBank.Outcome {
      submitted.append(command)
      if submitted.count == 1 { throw ConnectionFailure.unavailable("Lost receipt") }
      return .result(attempt: "fresh", item: ReviewBankTests.item,
                     answer: .probe(values: ["b"], dontKnow: false, confidence: 50, correct: true,
                                    thinking: nil, readingThinking: nil),
                     reveal: .probe(correctValues: ["b"], explanation: "Saved explanation"))
    }
    func identicalRetries() -> Bool { submitted.count == 2 && submitted[0] == submitted[1] }
  }
}
