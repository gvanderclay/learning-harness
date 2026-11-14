import Connection
import Foundation
import Testing

struct ProbeCompletionLiveBackendTests {
  @Test(
    .enabled(if: ProcessInfo.processInfo.environment["LH_SWIFT_INTEGRATION"] == "1"),
    .timeLimit(.minutes(1))
  )
  func nativeClientAnswersTheFixedPartialCardAndReachesPlanning() async throws {
    let environment = ProcessInfo.processInfo.environment
    let address = try #require(environment["LH_BASE_URL"])
    let url = try #require(URL(string: address))
    let token = try #require(environment["LH_TOKEN"])
    let backend = BackendConnection(address: .init(url: url, bearer: token))
    try await backend.awaitReadiness()
    let createID = try #require(UUID(uuidString: "00000000-0000-4000-8000-000000000043"))
    let id = try await backend.createLearning(recall: false, createID: createID)
    _ = try await backend.submit(
      id, id: .init(UUID()), action: .message("COMPLETION FIXTURE Learn shared cache reads.")
    )
    var current = try await settled(backend, id)
    for value in ["many", "wait"] {
      let diagnostic = try pending(current)
      guard case .probe = diagnostic else {
        Issue.record("Expected a choice diagnostic before the partial-finish card.")
        return
      }
      _ = try await backend.submit(
        id, id: .init(UUID()),
        action: .answer(diagnostic.id, .submit(
          values: [value], dontKnow: false, text: nil, other: nil,
          confidence: 90, thinking: nil, thinkingWhileReading: nil
        ))
      )
      current = try await settled(backend, id)
    }
    #expect(current.phase == .probe)
    #expect(current.history.contains { if case .handoff = $0 { true } else { false } } == false)
    let card = try pending(current)
    guard case .ask(let questionID, let text, let details, let choices, false) = card else {
      Issue
        .record("Expected the fixed partial-finish card decoded as the existing ask presentation.")
      return
    }
    #expect(text == "Some assessment limits are still unmeasured. How would you like to proceed?")
    #expect(details?.contains("upper boundary unmeasured") == true)
    #expect(choices.map(\.label) == [
      "Continue diagnosis",
      "Begin teaching with these limits",
      "Pause here"
    ])
    #expect(choices.map(\.value) == ["continue", "begin-teaching", "pause"])
    _ = try await backend.submit(
      id, id: .init(UUID()),
      action: .answer(questionID, .submit(
        values: ["begin-teaching"], dontKnow: false, text: nil, other: nil,
        confidence: nil, thinking: nil, thinkingWhileReading: nil
      ))
    )
    let planned = try await settled(backend, id)
    #expect(planned.phase == .plan)
    #expect(planned.recovery == .none)
    let assessment = try #require(planned.history.compactMap { item -> Assessment? in
      if case .handoff(_, let assessment) = item { return assessment }
      return nil
    }.first)
    #expect(assessment.forLearner?.contains("upper boundary unmeasured") == true)
    #expect(planned.history.contains { if case .plan = $0 { true } else { false } })
  }

  private func pending(_ snapshot: SessionSnapshot) throws -> QuestionPresentation {
    try #require(snapshot.history.compactMap { item -> QuestionPresentation? in
      if case .question(_, let content, nil, nil, _) = item { return content }
      return nil
    }.first)
  }

  private func settled(
    _ backend: BackendConnection,
    _ id: SessionID
  ) async throws -> SessionSnapshot {
    try await withThrowingTaskGroup(of: SessionSnapshot.self) { group in
      group.addTask {
        for try await update in try await backend.watch(id) {
          if case .ended = update { return try await backend.open(id) }
        }
        throw ConnectionFailure.invalidResponse
      }
      group.addTask {
        try await Task.sleep(for: .seconds(10))
        throw ConnectionFailure.invalidResponse
      }
      defer { group.cancelAll() }
      return try #require(try await group.next())
    }
  }
}
