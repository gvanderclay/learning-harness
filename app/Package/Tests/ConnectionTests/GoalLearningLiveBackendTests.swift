import Connection
import Foundation
import Testing

struct GoalLearningLiveBackendTests {
  @Test(
    .enabled(if: ProcessInfo.processInfo.environment["LH_SWIFT_INTEGRATION"] == "1"),
    .timeLimit(.minutes(1)), arguments: [false, true]
  )
  func generatedClientPreservesGoalOnlyLearningAcrossProbeAndResume(recall: Bool) async throws {
    let environment = ProcessInfo.processInfo.environment
    let address = try #require(environment["LH_BASE_URL"])
    let url = try #require(URL(string: address))
    let token = try #require(environment["LH_TOKEN"])
    let backend = BackendConnection(address: .init(url: url, bearer: token))
    try await backend.awaitReadiness()

    let createID = UUID()
    let id = try await backend.createLearning(recall: recall, createID: createID)
    let repeated = try await backend.createLearning(recall: recall, createID: createID)
    #expect(id == repeated)
    #expect(id == (try SessionID.forLearningCreation(createID: createID)))
    #expect(id.value.hasPrefix("learning_"))

    let initial = try await backend.open(id)
    #expect(initial.lab == nil)
    #expect(initial.history.isEmpty)
    #expect(initial.phase == .probe)
    #expect(initial.continuation == nil)
    let idle = try await settled(backend, id)
    #expect(idle.history == initial.history)
    #expect(idle.revision == initial.revision)
    await #expect(throws: ConnectionFailure.self) {
      _ = try await backend.createLearning(recall: recall == false, createID: createID)
    }

    // This fixture checks transport/mechanics, not whether its scripted cache question fits this goal.
    let opening = "  I want to understand replicas.\nUse consistency trade-offs.  "
    let command = CommandID(UUID())
    let action = SessionAction.message(opening)
    #expect(try await backend.commandAccepted(id, id: command, action: action) == false)
    _ = try await backend.submit(id, id: command, action: action)
    _ = try await backend.submit(id, id: command, action: action)
    let pending = try await settled(backend, id)
    #expect(pending.lab == nil)
    #expect(pending.history.filter {
      if case .text(_, .learner, opening, _) = $0 { return true }
      return false
    }.count == 1)
    #expect(try await backend.commandAccepted(id, id: command, action: action))
    await #expect(throws: ConnectionFailure.self) {
      _ = try await backend.commandAccepted(id, id: command, action: .message("Changed goal"))
    }
    let catalog = try await backend.catalog()
    let listed = try #require(catalog.learningSessions.first { $0.id == id })
    #expect(listed.mechanics == (recall ? .recall : .choice))
    #expect(listed.title == "I want to understand replicas. Use consistency trade-offs.")
    #expect(catalog.labs.flatMap(\.sessions).contains { $0.id == id } == false)

    let first = try #require(pending.history.compactMap { item -> QuestionPresentation? in
      if case .question(_, let content, nil, nil, _) = item { return content }
      return nil
    }.first)
    let reopenedQuestion = try await backend.open(id)
    #expect(reopenedQuestion.history == pending.history)
    #expect(reopenedQuestion.revision == pending.revision)
    #expect(reopenedQuestion.continuation == nil)
    _ = try await backend.submit(
      id, id: .init(UUID()),
      action: .answer(first.id, .submit(
        values: recall ? [] : ["many"], dontKnow: false,
        text: recall ? "Each miss independently queries the database." : nil,
        other: nil, confidence: recall ? nil : 70, thinking: "No coordination",
        thinkingWhileReading: nil
      ))
    )
    let answered = try await settled(backend, id)
    let saved = try #require(answered.history.first { $0.id == first.id.value })
    switch saved {
    case .question(
      _,
      _,
      .probe(let values, false, 70, true, _, _)?,
      .probe(_, let explanation)?,
      _
    ):
      #expect(values == ["many"])
      #expect(explanation.contains("PRIVATE EXPLANATION"))
    case .question(_, _, .recall(let text, _, _)?, .recall(let commitment)?, _):
      #expect(text.contains("independently"))
      #expect(commitment.contains("PRIVATE COMMITMENT"))
    default:
      Issue.record("Expected the authoritative saved answer and reveal.")
    }

    let next = try #require(answered.history.compactMap { item -> QuestionPresentation? in
      if case .question(_, let content, nil, nil, _) = item { return content }
      return nil
    }.first)
    _ = try await backend.submit(id, id: .init(UUID()), action: .answer(next.id, .skip))
    let completed = try await settled(backend, id)
    #expect(completed.phase == .plan)
    #expect(completed.lab == nil)
    #expect(completed.continuation == nil)
    #expect(completed.history.contains { if case .handoff = $0 { true } else { false } })
    let restored = try await backend.open(id)
    #expect(restored.history == completed.history)
    #expect(restored.revision == completed.revision)
    let afterResume = try await settled(backend, id)
    #expect(afterResume.history == completed.history)
    #expect(afterResume.revision == completed.revision)
  }

  private func settled(_ backend: BackendConnection, _ id: SessionID) async throws
    -> SessionSnapshot
  {
    for try await update in try await backend.watch(id) {
      if case .ended = update { return try await backend.open(id) }
    }
    throw ConnectionFailure.invalidResponse
  }
}
