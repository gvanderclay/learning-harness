import Connection
import Foundation
import Questions
import Testing

@testable import Session

private actor TestBackend {
  enum Behavior { case accept, reject, loseResponse }
  let id = SessionID(String(repeating: "a", count: 32))
  var behavior: Behavior = .accept
  var history: [ConversationItem] = []
  var continuation: TurnID?
  var revision = 0
  var commands: [(CommandID, SessionAction)] = []
  var accepted: Set<CommandID> = []
  var feeds: [UUID: AsyncThrowingStream<SessionUpdate, any Error>.Continuation] = [:]
  var closeWaiter: CheckedContinuation<Void, Never>?

  func configure(
    _ behavior: Behavior, history: [ConversationItem] = [], continuation: TurnID? = nil
  ) {
    self.behavior = behavior
    self.history = history
    self.continuation = continuation
  }

  func watch(_ session: SessionID) -> AsyncThrowingStream<SessionUpdate, any Error> {
    let (stream, sink) = AsyncThrowingStream<SessionUpdate, any Error>.makeStream()
    let key = UUID()
    feeds[key] = sink
    sink.onTermination = { _ in Task { await self.remove(key) } }
    sink.yield(
      .restored(
        .init(
          id: session, lab: "cache-stampede", revision: revision, history: history, phase: .probe,
          continuation: continuation)))
    sink.yield(.ended(revision: revision, continuation: continuation))
    return stream
  }

  func remove(_ key: UUID) {
    feeds[key] = nil
    if feeds.isEmpty {
      closeWaiter?.resume()
      closeWaiter = nil
    }
  }

  func waitClosed() async {
    if feeds.isEmpty { return }
    await withCheckedContinuation { closeWaiter = $0 }
  }

  func submit(_ session: SessionID, _ id: CommandID, _ action: SessionAction) throws -> Acceptance {
    commands.append((id, action))
    if behavior == .reject { throw ConnectionFailure.conflict("busy") }
    if accepted.insert(id).inserted {
      revision += 1
      switch action {
      case .message(let text):
        history.append(.text(id: id.value.uuidString, author: .learner, text: text, failed: false))
      case .answer(let q, _):
        history = history.map {
          if case .question(let existing, let content, _, _, _) = $0, existing == q {
            return .question(id: q, content: content, answer: .skipped, reveal: nil)
          }
          return $0
        }
      case .continueInterrupted: continuation = nil
      case .useLab, .dismissSteer: break
      }
      for sink in feeds.values {
        for item in history { sink.yield(.saved(revision: revision, item: item)) }
      }
    }
    if behavior == .loseResponse {
      behavior = .accept
      throw URLError(.networkConnectionLost)
    }
    return Acceptance(command: id, revision: revision)
  }

  nonisolated var transport: SessionTransport {
    SessionTransport(
      watch: { await self.watch($0) }, submit: { try await self.submit($0, $1, $2) },
      abort: { _ in }, commandAccepted: { _, id, _ in await self.accepted.contains(id) })
  }
}

@MainActor
struct SessionModelTests {
  private let backend = TestBackend()
  private let id = SessionID(String(repeating: "a", count: 32))
  private let q = QuestionPresentation.recall(id: QuestionID("q"), text: "Recall", details: nil)

  @Test func siblingQuestionsAdvanceOnlyAfterSavedResultsAndKeepDraftsOnReconnect() async throws {
    let secondQuestion = QuestionPresentation.recall(
      id: QuestionID("second"), text: "Second question", details: nil)
    await backend.configure(.accept, history: [
      .question(id: QuestionID("q"), content: q, answer: nil, reveal: nil),
      .question(id: QuestionID("second"), content: secondQuestion, answer: nil, reveal: nil),
    ])
    let model = SessionModel(transport: backend.transport)
    try await model.open(id)
    let first = try #require(SessionReadingContent(entries: model.entries, progress: "").pending)
    guard case .question(let second) = model.entries[1].content else {
      Issue.record("Expected queued sibling")
      return
    }
    first.draft.text = "First answer"
    second.draft.text = "Queued draft"
    #expect(first.id == CardID("q"))
    #expect(SessionReadingContent(entries: model.entries, progress: "").sections.isEmpty)
    first.markSubmitting()
    #expect(SessionReadingContent(entries: model.entries, progress: "").pending === first)
    first.submissionFailed("Not accepted")
    #expect(SessionReadingContent(entries: model.entries, progress: "").pending === first)

    try await model.answer(first.id, draft: first.submission())
    let afterFirst = SessionReadingContent(entries: model.entries, progress: "")
    #expect(afterFirst.pending === second)
    #expect(afterFirst.sections.count == 1)
    #expect(model.canSend == false)
    #expect(model.hasOpenQuestion, "a queued sibling keeps the message field hidden")
    try await model.open(id)
    #expect(SessionReadingContent(entries: model.entries, progress: "").pending === second)
    #expect(second.draft.text == "Queued draft")
    try await model.answer(second.id, draft: .skip)
    let complete = SessionReadingContent(entries: model.entries, progress: "")
    #expect(complete.pending == nil)
    #expect(complete.sections.count == 2)
    #expect(model.canSend)
    #expect(!model.hasOpenQuestion, "the message field returns after the last skip")
    let commands = await backend.commands
    #expect(commands.count == 2)
    if case .answer(let question, _) = commands[0].1 {
      #expect(question == QuestionID("q"))
    } else {
      Issue.record("Expected first answer command")
    }
    if case .answer(let question, .skip) = commands[1].1 {
      #expect(question == QuestionID("second"))
    } else {
      Issue.record("Expected second skip command")
    }
    model.close()
    await backend.waitClosed()
  }

  @Test func exposesSnapshotLabAfterOpenAndReconnect() async throws {
    let model = SessionModel(transport: backend.transport)
    #expect(model.lab == nil)
    try await model.open(id)
    #expect(model.lab == "cache-stampede")
    try await model.open(id)
    #expect(model.lab == "cache-stampede")
    model.close()
    await backend.waitClosed()
  }

  @Test func rejectedSendLeavesNoPhantomAndKeepsDraft() async throws {
    await backend.configure(.reject)
    let model = SessionModel(transport: backend.transport)
    try await model.open(id)
    model.draft = "start"
    await #expect(throws: ConnectionFailure.self) { try await model.send("start") }
    #expect(model.entries.isEmpty)
    #expect(model.draft == "start")
    #expect(model.hasPendingCommand == false)
    model.close()
    await backend.waitClosed()
  }

  @Test func lostAcceptedResponseChecksWithoutPostingAgain() async throws {
    await backend.configure(.loseResponse)
    let model = SessionModel(transport: backend.transport)
    try await model.open(id)
    model.draft = "original"
    await #expect(throws: URLError.self) { try await model.send("original") }
    #expect(model.entries.count == 1)
    #expect(model.hasPendingCommand)
    #expect(model.canSend == false)
    model.draft = "edited after loss"
    try await model.retryPending()
    let commands = await backend.commands
    #expect(commands.count == 1)
    #expect(model.entries.count == 1)
    #expect(model.draft == "edited after loss")
    #expect(model.hasPendingCommand == false)
    model.close()
    await backend.waitClosed()
  }

  @Test func snapshotsPreserveWindowDraftAndRestoreResult() async throws {
    let pending = ConversationItem.question(
      id: QuestionID("q"), content: q, answer: nil, reveal: nil)
    await backend.configure(.accept, history: [pending])
    let model = SessionModel(transport: backend.transport)
    try await model.open(id)
    guard case .question(let card) = try #require(model.entries.first).content else {
      Issue.record("Expected a card")
      return
    }
    card.draft.text = "not sent"
    try await model.open(id)
    guard case .question(let restored) = try #require(model.entries.first).content else {
      Issue.record("Expected restored card")
      return
    }
    #expect(card === restored)
    #expect(restored.draft.text == "not sent")
    let answered = ConversationItem.question(
      id: QuestionID("q"), content: q,
      answer: .recall(text: "saved", thinking: "thought"), reveal: .recall(committedAnswer: "key"))
    await backend.configure(.accept, history: [answered])
    try await model.open(id)
    #expect(restored.result == .recall(answer: "saved", committed: "key", thinking: "thought"))
    #expect(restored.canSubmit == false)
    model.close()
    await backend.waitClosed()
  }

  @Test func continueRequiresOfferAndExplicitAction() async throws {
    let model = SessionModel(transport: backend.transport)
    try await model.open(id)
    #expect(model.canContinue == false)
    await #expect(throws: ConnectionFailure.self) { try await model.continueInterrupted() }
    await backend.configure(.accept, continuation: TurnID("interrupted"))
    try await model.open(id)
    #expect(model.canContinue)
    #expect(await backend.commands.isEmpty)
    try await model.continueInterrupted()
    #expect(await backend.commands.count == 1)
    #expect(model.continuation == nil)
    model.close()
    await backend.waitClosed()
  }

  @Test func windowsKeepIndependentDraftsAndAnswersUseSavedFacts() async throws {
    await backend.configure(
      .accept, history: [.question(id: QuestionID("q"), content: q, answer: nil, reveal: nil)])
    let first = SessionModel(transport: backend.transport)
    let second = SessionModel(transport: backend.transport)
    try await first.open(id)
    try await second.open(id)
    guard case .question(let cardA) = try #require(first.entries.first).content,
          case .question(let cardB) = try #require(second.entries.first).content
    else {
      Issue.record("Expected cards")
      return
    }
    cardA.draft.text = "one"
    cardB.draft.text = "two"
    #expect(cardA !== cardB)
    try await first.answer(CardID("q"), draft: .skip)
    #expect(cardA.result == .skipped)
    #expect(cardB.draft.text == "two")
    first.close()
    second.close()
    await backend.waitClosed()
  }

  @Test func sessionSwitchKeepsUncertainReceiptWithOriginalSession() async throws {
    await backend.configure(.loseResponse)
    let model = SessionModel(transport: backend.transport)
    try await model.open(id)
    await #expect(throws: URLError.self) { try await model.send("original") }
    try await model.open(SessionID(String(repeating: "b", count: 32)))
    #expect(model.hasPendingCommand == false)
    try await model.open(id)
    #expect(model.hasPendingCommand)
    try await model.retryPending()
    let commands = await backend.commands
    #expect(commands.count == 1)
    model.close()
    await backend.waitClosed()
  }
}
