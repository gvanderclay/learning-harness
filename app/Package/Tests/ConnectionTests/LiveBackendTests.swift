import Connection
import Foundation
import Testing

struct LiveBackendTests {
  @Test(
    .enabled(if: ProcessInfo.processInfo.environment["LH_SWIFT_INTEGRATION"] == "1"),
    .timeLimit(.minutes(1)), arguments: [false, true]
  )
  func generatedClientDrivesRealFauxProbe(recall: Bool) async throws {
    let env = ProcessInfo.processInfo.environment
    let address = try #require(env["LH_BASE_URL"])
    let url = try #require(URL(string: address))
    let token = try #require(env["LH_TOKEN"])
    let backend = BackendConnection(address: .init(url: url, bearer: token))
    try await backend.awaitReadiness()
    let createID = UUID()
    let id = try await backend.create(lab: "cache-stampede", recall: recall, createID: createID)
    let repeated = try await backend.create(
      lab: "cache-stampede", recall: recall, createID: createID
    )
    #expect(id == repeated)
    #expect(id == (try SessionID.forCreation(lab: "cache-stampede", createID: createID)))
    let initial = try await backend.open(id)
    #expect(initial.continuation == nil)
    let command = CommandID(UUID())
    _ = try await backend.submit(id, id: command, action: .message("Start the lab."))
    _ = try await backend.submit(id, id: command, action: .message("Start the lab."))
    let pending = try await settled(backend, id)
    let card = try #require(
      pending.history.compactMap { item -> QuestionPresentation? in
        if case .question(_, let content, nil, nil, _) = item { return content }
        return nil
      }.first
    )
    #expect(
      pending.history.filter {
        if case .text(_, .learner, "Start the lab.", _) = $0 { return true }
        return false
      }.count == 1
    )
    try await backend.abort(id)
    let afterAbort = try await backend.open(id)
    #expect(afterAbort.history == pending.history)
    _ = try await backend.submit(
      id, id: CommandID(UUID()),
      action: .answer(
        card.id,
        .submit(
          values: recall ? [] : ["many"], dontKnow: false,
          text: recall ? "Each miss independently queries the database." : nil,
          other: nil, confidence: recall ? nil : 70, thinking: "No coordination",
          thinkingWhileReading: nil
        )
      )
    )
    let answered = try await settled(backend, id)
    let saved = try #require(answered.history.first { $0.id == card.id.value })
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
    default: Issue.record("Expected the backend's saved answer and reveal.")
    }
    let ask = try #require(
      answered.history.compactMap { item -> QuestionPresentation? in
        if case .question(_, let content, nil, nil, _) = item { return content }
        return nil
      }.first
    )
    _ = try await backend.submit(id, id: CommandID(UUID()), action: .answer(ask.id, .skip))
    let ready = try await settled(backend, id)
    #expect(ready.phase == .plan)
    #expect(ready.continuation == nil)
    let assessment = try #require(ready.history.compactMap { item -> Assessment? in
      if case .handoff(_, let assessment) = item { return assessment }
      return nil
    }.first)
    #expect(assessment
      .forLearner ==
      "- You can follow independent cache reads.\n- You'll start by tracing shared requests, where your explanation got shaky.")
    #expect(assessment.strands == [.init(
      name: "Cache misses", assessment: "Floor: independent reads. Ceiling: coordination."
    )])
    #expect(assessment.summary == "Start with fan-out, then coordinate misses.")
    let reopened = try await backend.open(id)
    #expect(reopened.history == ready.history)
    let unauthorized = BackendConnection(address: .init(url: url, bearer: "wrong"))
    await #expect(throws: ConnectionFailure.self) { _ = try await unauthorized.open(id) }
  }

  private func settled(_ backend: BackendConnection, _ id: SessionID) async throws
    -> SessionSnapshot
  {
    let feed = try await backend.watch(id)
    for try await event in feed {
      if case .ended = event { return try await backend.open(id) }
    }
    throw ConnectionFailure.invalidResponse
  }
}
