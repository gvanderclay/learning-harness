import Connection
import Foundation
import Questions
import Testing
@testable import Session

actor RecoveryBackend {
  enum CheckFault: Sendable { case unavailable, conflict }
  var history: [ConversationItem] = []
  var recovery: SessionRecovery = .none
  var phase: SessionSnapshot.Phase = .probe
  var posts: [(SessionID, CommandID, SessionAction)] = []
  var checks: [(SessionID, CommandID, SessionAction)] = []
  var receipts: [CommandID: SessionAction] = [:]
  var loseNext = false
  var acceptLost = false
  var checkFault: CheckFault?
  var submitFault: ConnectionFailure?
  var failWatchAfterCheck = false
  var failWatch = false
  var heldCheck: AsyncStream<Void>?
  let checkReached = AsyncStream<Void>.makeStream()
  var watchCount = 0

  func configure(history: [ConversationItem] = [], recovery: SessionRecovery = .none,
                 phase: SessionSnapshot.Phase = .probe) {
    self.history = history
    self.recovery = recovery
    self.phase = phase
  }
  func lose(accepted: Bool) { loseNext = true; acceptLost = accepted }
  func fault(_ fault: CheckFault?) { checkFault = fault }
  func rejectSubmit(_ fault: ConnectionFailure?) { submitFault = fault }
  func failReconnectAfterCheck() { failWatchAfterCheck = true }
  func holdCheck(_ stream: AsyncStream<Void>) { heldCheck = stream }
  func reachedCheck() async { for await _ in checkReached.stream { return } }

  func watch(_ session: SessionID) throws -> AsyncThrowingStream<SessionUpdate, any Error> {
    watchCount += 1
    if failWatch { throw URLError(.notConnectedToInternet) }
    let feed = AsyncThrowingStream<SessionUpdate, any Error>.makeStream()
    feed.continuation.yield(.restored(.init(
      id: session, revision: receipts.count, history: history, phase: phase,
      continuation: nil, recovery: recovery
    )))
    feed.continuation.yield(.ended(revision: receipts.count, continuation: nil, recovery: recovery))
    return feed.stream
  }
  func accept(_ command: CommandID, _ action: SessionAction) throws {
    if let prior = receipts[command] {
      guard prior == action else { throw ConnectionFailure.conflict("id-reused") }
      return
    }
    receipts[command] = action
    switch action {
    case .message(let text):
      history.append(.text(
        id: command.value.uuidString,
        author: .learner,
        text: text,
        failed: false
      ))
    case .answer(let id, let input):
      history = history.map {
        if case .question(let question, let content, _, _, _) = $0, id == question {
          if case .submit(_, _, let text, _, _, let thinking, _) = input,
             case .recall = content {
            return .question(
              id: id,
              content: content,
              answer: .recall(text: text ?? "", thinking: thinking),
              reveal: .recall(committedAnswer: "Saved key")
            )
          }
          return .question(id: id, content: content, answer: .skipped, reveal: nil)
        }
        return $0
      }
    case .continueInterrupted: recovery = .none
    case .useLab: break
    }
  }
  func landOriginal() throws {
    let command = try #require(posts.first)
    try accept(command.1, command.2)
  }
  func submit(_ session: SessionID, _ command: CommandID,
              _ action: SessionAction) throws -> Acceptance {
    posts.append((session, command, action))
    if let submitFault { throw submitFault }
    if loseNext {
      loseNext = false
      if acceptLost { try accept(command, action) }
      throw URLError(.networkConnectionLost)
    }
    try accept(command, action)
    return Acceptance(command: command, revision: receipts.count)
  }
  func check(_ session: SessionID, _ command: CommandID,
             _ action: SessionAction) async throws -> Bool {
    checks.append((session, command, action))
    // Capture the answer before the suspended response to exercise a delayed original POST.
    let accepted = receipts[command] == action
    if let stream = heldCheck {
      heldCheck = nil
      checkReached.continuation.yield(())
      for await _ in stream { break }
    }
    if let checkFault {
      switch checkFault {
      case .unavailable: throw URLError(.notConnectedToInternet)
      case .conflict: throw ConnectionFailure.conflict("id-reused")
      }
    }
    if failWatchAfterCheck { failWatch = true }
    return accepted
  }
  nonisolated var transport: SessionTransport {
    .init(watch: { try await self.watch($0) },
          submit: { try await self.submit($0, $1, $2) }, abort: { _ in },
          commandAccepted: { try await self.check($0, $1, $2) })
  }
}

@MainActor
struct SessionRecoveryTests {
  let id = SessionID(String(repeating: "a", count: 32))
  let next = SessionID(String(repeating: "b", count: 32))
  let turn = TurnID("failed-turn")
  let q = QuestionPresentation.recall(id: QuestionID("q"), text: "Recall", details: nil)

  @Test func failureReopensInertAndExplicitRetryUsesContinueNotLearnerInput() async throws {
    let backend = RecoveryBackend()
    await backend.configure(history: [
      .text(id: "learner", author: .learner, text: "Saved input", failed: false),
      .text(id: "partial", author: .tutor, text: "Saved partial", failed: true)
    ], recovery: .failed(turn))
    let model = SessionModel(transport: backend.transport)
    defer { model.close() }
    try await model.open(id)
    #expect(model.replyFailed)
    #expect(model.canRetryReply)
    #expect(model.canSend == false)
    #expect(model.canContinue == false)
    #expect(await backend.posts.isEmpty)
    try await model.open(id)
    #expect(await backend.posts.isEmpty)
    try await model.retryReply()
    let posts = await backend.posts
    #expect(posts.count == 1)
    #expect(posts.first?.2 == .continueInterrupted)
    #expect(model.entries.count == 2)
    #expect(model.replyFailed == false)
  }

  @Test func interruptedAndAbortedRepliesOfferContinueNotRetryAndDisconnectIsSeparate(
  ) async throws {
    for recovery in [SessionRecovery.interrupted(turn), .aborted(turn)] {
      let backend = RecoveryBackend()
      await backend.configure(recovery: recovery)
      let model = SessionModel(transport: backend.transport)
      try await model.open(id)
      #expect(model.canContinue)
      #expect(model.canRetryReply == false)
      model.apply(.connectionInterrupted(message: "Connection lost"))
      #expect(model.isConnected == false)
      #expect(model.canContinue == false)
      #expect(model.canRetryReply == false)
      #expect(await backend.posts.isEmpty)
      model.close()
    }
  }

  @Test func pendingQuestionsAndAssessmentBlockRecoveryEvenWithInconsistentRecoveryOffer(
  ) async throws {
    let backend = RecoveryBackend()
    await backend.configure(history: [.question(id: q.id, content: q, answer: nil, reveal: nil)],
                            recovery: .failed(turn))
    let model = SessionModel(transport: backend.transport)
    defer { model.close() }
    try await model.open(id)
    #expect(model.canAnswer)
    #expect(model.canRetryReply == false)
    await #expect(throws: ConnectionFailure.self) { try await model.retryReply() }
    await backend.configure(recovery: .failed(turn), phase: .plan)
    try await model.open(id)
    #expect(model.canRetryReply == false)
    #expect(model.canContinue == false)
    #expect(model.canAnswer == false)
    #expect(await backend.posts.isEmpty)
  }

  @Test func missingMustBeConfirmedThenExplicitRetryKeepsOriginalIDAndPayload() async throws {
    let backend = RecoveryBackend()
    await backend.lose(accepted: false)
    let model = SessionModel(transport: backend.transport)
    defer { model.close() }
    try await model.open(id)
    model.draft = " Exact original\n"
    await #expect(throws: URLError.self) { try await model.send(model.draft) }
    #expect(model.hasPendingCommand)
    #expect(model.canSend == false)
    try await model.retryPending()
    #expect(await backend.posts.count == 1, "A check never resubmits")
    #expect(model.pendingConfirmedMissing)
    #expect(model.hasPendingCommand)
    #expect(model.canSend == false)
    model.draft = "Edited after uncertainty"
    try await model.retryPending()
    let posts = await backend.posts
    #expect(posts.count == 2)
    #expect(posts[0].1 == posts[1].1)
    #expect(posts[0].2 == posts[1].2)
    #expect(model.draft == "Edited after uncertainty")
    #expect(model.hasPendingCommand == false)
    #expect(model.entries.count == 1)
    let checks = await backend.checks
    #expect(checks.count == 2)
    #expect(checks.allSatisfy { $0.1 == posts[0].1 && $0.2 == posts[0].2 })
  }

  @Test(arguments: [
    ConnectionFailure.conflict("busy"), .invalid("invalid"), .unauthorized, .missing
  ], [false, true])
  func rejectedRecoveryResendKeepsOriginalUntilLateAcceptance(
    fault: ConnectionFailure, answering: Bool
  ) async throws {
    let backend = RecoveryBackend()
    if answering {
      await backend.configure(history: [.question(id: q.id, content: q, answer: nil, reveal: nil)])
    }
    let model = SessionModel(transport: backend.transport)
    defer { model.close() }
    try await model.open(id)
    model.draft = "Original message"
    let card = SessionReadingContent(entries: model.entries, progress: "").pending
    card?.draft.text = "Original answer"
    await backend.lose(accepted: false)
    await #expect(throws: URLError.self) {
      if let card { try await model.answer(card, draft: card.submission()) }
      else { try await model.send(model.draft) }
    }
    try await model.retryPending()
    #expect(model.pendingConfirmedMissing)
    await backend.rejectSubmit(fault)
    await #expect(throws: ConnectionFailure.self) { try await model.retryPending() }
    #expect(await backend.checks.count == 2, "Both checks found the original missing")
    let posts = await backend.posts
    #expect(posts.count == 2)
    #expect(posts[0].1 == posts[1].1)
    #expect(posts[0].2 == posts[1].2)
    #expect(model.hasPendingCommand)
    #expect(model.pendingConfirmedMissing == false)
    #expect(model.canSend == false)
    #expect(model.canAnswer == false)
    #expect(model.canContinue == false)
    #expect(model.canRetryReply == false)
    #expect(model.draft == "Original message")
    #expect(card?.draft.text == (answering ? "Original answer" : nil))
    #expect(model.error == "Response uncertain. Check whether your saved command was accepted.")
    if let card {
      #expect(card.error == "Response uncertain. Check saved acceptance before retrying.")
    }

    // A competing turn's rejection resolved only the resend, not this delayed original.
    try await backend.landOriginal()
    try await model.retryPending()
    #expect(await backend.checks.count == 3)
    #expect(await backend.posts.count == 2, "Accepted originals reconcile without another POST")
    #expect(model.hasPendingCommand == false)
    if let card {
      #expect(card.result == .recall(
        answer: "Original answer",
        committed: "Saved key",
        thinking: nil
      ))
    } else {
      #expect(model.entries.count == 1)
      #expect(model.draft.isEmpty)
    }
  }

  @Test func missingAnswerRetryUsesCapturedPayloadNotEditedCardDraft() async throws {
    let backend = RecoveryBackend()
    await backend.configure(history: [.question(id: q.id, content: q, answer: nil, reveal: nil)])
    let model = SessionModel(transport: backend.transport)
    defer { model.close() }
    try await model.open(id)
    let card = try #require(SessionReadingContent(entries: model.entries, progress: "").pending)
    card.draft.text = "Original recall"
    card.draft.thinking = "Original reasoning"
    let original = card.submission()
    await backend.lose(accepted: false)
    await #expect(throws: URLError.self) { try await model.answer(card, draft: original) }
    #expect(model.canAnswer == false)
    #expect(card.draft.text == "Original recall")
    try await model.retryPending()
    #expect(model.pendingConfirmedMissing)
    #expect(await backend.posts.count == 1)
    card.draft.text = "Edited but not submitted"
    card.draft.thinking = "New reasoning"
    try await model.retryPending()
    let posts = await backend.posts
    #expect(posts.count == 2)
    #expect(posts[0].1 == posts[1].1)
    #expect(posts[0].2 == posts[1].2)
    #expect(card.result == .recall(
      answer: "Original recall",
      committed: "Saved key",
      thinking: "Original reasoning"
    ))
    #expect(card.draft.text == "Edited but not submitted")
    #expect(model.hasPendingCommand == false)
  }

  @Test(arguments: [RecoveryBackend.CheckFault.unavailable, .conflict])
  func failedAcceptanceCheckNeverUnlocksOrPosts(fault: RecoveryBackend.CheckFault) async throws {
    let backend = RecoveryBackend()
    await backend.lose(accepted: false)
    let model = SessionModel(transport: backend.transport)
    defer { model.close() }
    try await model.open(id)
    model.draft = "Kept"
    await #expect(throws: URLError.self) { try await model.send("Kept") }
    await backend.fault(fault)
    await #expect(throws: (any Error).self) { try await model.retryPending() }
    #expect(model.hasPendingCommand)
    #expect(model.pendingConfirmedMissing == false)
    #expect(model.canSend == false)
    #expect(model.canAnswer == false)
    #expect(model.draft == "Kept")
    #expect(await backend.posts.count == 1)
  }

  @Test func acceptedReceiptWithFailedReconnectNeverBecomesResubmittable() async throws {
    let backend = RecoveryBackend()
    await backend.lose(accepted: true)
    let model = SessionModel(transport: backend.transport)
    defer { model.close() }
    try await model.open(id)
    model.draft = "Accepted"
    await #expect(throws: URLError.self) { try await model.send("Accepted") }
    await backend.failReconnectAfterCheck()
    try await model.retryPending()
    #expect(model.hasPendingCommand == false)
    #expect(model.isConnected == false)
    #expect(model.draft.isEmpty)
    #expect(model.error == "Command accepted. Reconnect to restore its saved result.")
    try await model.retryPending()
    #expect(await backend.posts.count == 1)
  }

  @Test func originalLandingAfterNegativeCheckIsStillIdempotent() async throws {
    let backend = RecoveryBackend()
    await backend.lose(accepted: false)
    let model = SessionModel(transport: backend.transport)
    defer { model.close() }
    try await model.open(id)
    await #expect(throws: URLError.self) { try await model.send("Original") }
    try await model.retryPending()
    let gate = AsyncStream<Void>.makeStream()
    await backend.holdCheck(gate.stream)
    let retry = Task { try await model.retryPending() }
    await backend.reachedCheck()
    try await backend.landOriginal()
    gate.continuation.yield(())
    try await retry.value
    #expect(await backend.posts.count == 2)
    #expect(model.entries.count == 1)
    #expect(model.hasPendingCommand == false)
  }

  @Test(arguments: [false, true], [false, true])
  func cancelledOrSupersededCheckCannotConfirmMissingOrUnlockNewSession(cancel: Bool,
                                                                        accepted: Bool) async throws {
    let backend = RecoveryBackend()
    await backend.lose(accepted: false)
    let model = SessionModel(transport: backend.transport)
    defer { model.close() }
    try await model.open(id)
    await #expect(throws: URLError.self) { try await model.send("Original") }
    if accepted { try await backend.landOriginal() }
    let gate = AsyncStream<Void>.makeStream()
    await backend.holdCheck(gate.stream)
    let retry = Task { try await model.retryPending() }
    await backend.reachedCheck()
    if cancel { retry.cancel() } else { try await model.open(next) }
    gate.continuation.yield(())
    await #expect(throws: CancellationError.self) { try await retry.value }
    if !cancel {
      #expect(model.sessionID == next)
      #expect(model.canSend)
      #expect(model.hasPendingCommand == false)
      try await model.open(id)
    }
    #expect(model.hasPendingCommand)
    #expect(model.pendingConfirmedMissing == false)
    #expect(model.canSend == false)
    #expect(await backend.posts.count == 1)
  }

  @Test func uncertainFinalAnswerReconcilesSavedAssessmentAndKeepsDraftAndCardIdentity(
  ) async throws {
    let backend = RecoveryBackend()
    await backend.configure(history: [.question(id: q.id, content: q, answer: nil, reveal: nil)])
    let model = SessionModel(transport: backend.transport)
    defer { model.close() }
    try await model.open(id)
    let card = try #require(SessionReadingContent(entries: model.entries, progress: "").pending)
    card.draft.text = "Original answer"
    await backend.lose(accepted: true)
    await #expect(throws: URLError.self) { try await model.answer(card, draft: .skip) }
    #expect(model.hasPendingCommand)
    await backend.configure(history: [
      .question(id: q.id, content: q, answer: .skipped, reveal: nil),
      .handoff(
        id: "assessment",
        assessment: .init(strands: [.init(name: "Cache", assessment: "Saved")], forLearner: nil)
      )
    ], phase: .plan)
    try await model.retryPending()
    #expect(model.teacherReady)
    #expect(model.hasPendingCommand == false)
    #expect(card.result == .skipped)
    #expect(card.draft.text == "Original answer")
    #expect(model.canSend == false)
    #expect(model.canRetryReply == false)
    #expect(await backend.posts.count == 1)
  }

  @Test func staleQuestionClosureAndQueuedSiblingCannotSubmit() async throws {
    let backend = RecoveryBackend()
    let second = QuestionPresentation.recall(id: QuestionID("second"), text: "Second", details: nil)
    await backend.configure(history: [
      .question(id: q.id, content: q, answer: nil, reveal: nil),
      .question(id: second.id, content: second, answer: nil, reveal: nil)
    ])
    let model = SessionModel(transport: backend.transport)
    defer { model.close() }
    try await model.open(id)
    let original = try #require(SessionReadingContent(entries: model.entries, progress: "").pending)
    await #expect(throws: ConnectionFailure.self) { try await model.answer(
      CardID("second"),
      draft: .skip
    ) }
    try await model.open(next)
    await #expect(throws: ConnectionFailure.self) { try await model.answer(original, draft: .skip) }
    #expect(await backend.posts.isEmpty)
    #expect(original.submissionPending == false)
  }
}
