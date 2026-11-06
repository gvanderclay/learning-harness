import Connection
import Foundation
import Testing
@testable import Session

@MainActor
struct SessionRecoveryLiveBackendTests {
  @Test(
    .enabled(if: ProcessInfo.processInfo.environment["LH_SWIFT_INTEGRATION"] == "1"),
    .timeLimit(.minutes(1)), arguments: ["opening-returned", "answer-thrown"]
  )
  func generatedClientRestoresFailureAndRetriesOnlySavedReply(fault: String) async throws {
    let environment = ProcessInfo.processInfo.environment
    let address = try #require(environment["LH_BASE_URL"])
    let url = try #require(URL(string: address))
    let token = try #require(environment["LH_TOKEN"])
    let backend = BackendConnection(address: .init(url: url, bearer: token))
    let id = try await backend.create(lab: "cache-stampede", recall: false, createID: UUID())
    let opening = "RECOVERY FIXTURE \(fault) \(UUID().uuidString)"
    let command = CommandID(UUID())
    #expect(try await backend.commandAccepted(id, id: command, action: .message(opening)) == false)
    _ = try await backend.submit(id, id: command, action: .message(opening))
    #expect(try await backend.commandAccepted(id, id: command, action: .message(opening)))
    var saved = try await settled(backend, id)
    if fault.hasPrefix("answer") {
      let question = try #require(saved.history.compactMap { item -> QuestionID? in
        if case .question(let id, _, nil, nil, _) = item { return id }
        return nil
      }.first)
      _ = try await backend.submit(id, id: .init(UUID()), action: .answer(question, .skip))
      saved = try await settled(backend, id)
    }
    guard case .failed = saved.recovery else {
      Issue.record("Expected saved provider failure")
      return
    }
    let model = SessionModel(connection: backend)
    defer { model.close() }
    try await model.open(id)
    #expect(model.replyFailed)
    #expect(model.canRetryReply)
    #expect(model.canContinue == false)
    let reopened = try await backend.open(id)
    #expect(reopened.revision == saved.revision, "Resume must be inert")
    #expect(reopened.history == saved.history)
    #expect(model.error?.contains("PRIVATE") != true)
    try await model.retryReply()
    let retried = try await settled(backend, id)
    #expect(retried.recovery == .none)
    #expect(retried.history.filter {
      if case .text(_, .learner, opening, _) = $0 { return true }
      return false
    }.count == 1)
    let savedAnswers = retried.history.filter {
      if case .question(_, _, .skipped?, _, _) = $0 { return true }
      return false
    }
    #expect(savedAnswers.count == (fault.hasPrefix("answer") ? 1 : 0))
    // A delayed duplicate of the original submission cannot add input or start another reply.
    _ = try await backend.submit(id, id: command, action: .message(opening))
    let replayed = try await backend.open(id)
    #expect(replayed.revision == retried.revision)
    #expect(replayed.history == retried.history)
  }

  private func settled(
    _ backend: BackendConnection,
    _ id: SessionID
  ) async throws -> SessionSnapshot {
    for try await update in try await backend.watch(id) {
      if case .ended = update { return try await backend.open(id) }
    }
    throw ConnectionFailure.invalidResponse
  }
}
