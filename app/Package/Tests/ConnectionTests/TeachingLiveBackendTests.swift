import Connection
import Foundation
import Testing

/// Actual generated-client journeys against the real faux server (LH_SWIFT_INTEGRATION=1).
/// The scripted teacher proves transport, persistence and mechanics, not teaching quality.
struct TeachingLiveBackendTests {
  private func connect() async throws -> BackendConnection {
    let environment = ProcessInfo.processInfo.environment
    let address = try #require(environment["LH_BASE_URL"])
    let url = try #require(URL(string: address))
    let token = try #require(environment["LH_TOKEN"])
    let backend = BackendConnection(address: .init(url: url, bearer: token))
    try await backend.awaitReadiness()
    return backend
  }

  @Test(
    .enabled(if: ProcessInfo.processInfo.environment["LH_SWIFT_INTEGRATION"] == "1"),
    .timeLimit(.minutes(2)), arguments: [false, true]
  )
  func goalReachesAMapApprovalAPredictionAndACheckWithBothMechanics(recall: Bool) async throws {
    let backend = try await connect()
    let id = try await probeToPlan(backend, recall: recall)

    let planned = try await backend.open(id)
    #expect(planned.phase == .plan)
    #expect(planned.mode == .teacher)
    #expect(planned.recovery == .none)
    #expect(planned.lab == nil)
    #expect(planned.title != nil)
    #expect(planned.history.contains { if case .handoff = $0 { true } else { false } })
    let map = try #require(maps(planned).last)
    #expect(map.version >= 1)
    #expect(!map.nodes.isEmpty)
    #expect(pending(planned) == nil, "planning waits for the learner; nothing is asked")
    #expect(taggedQuestions(planned).isEmpty, "creating the map does not begin teaching")
    #expect(planned.standing?.position == nil)

    // Approval is an ordinary message. No confirmation command exists.
    _ = try await backend.submit(
      id, id: .init(UUID()), action: .message("That route looks right. Go ahead."))
    let predicting = try await settled(backend, id)
    let prediction = try #require(pending(predicting))
    let predictTag = try #require(prediction.tag)
    #expect(predictTag.kind == .predict, "predictions arrive open before the teaching")
    #expect(map.nodes.contains { $0.id == predictTag.nodeID })
    #expect(predicting.phase == .teach)
    #expect(predicting.standing?.position == predictTag.nodeID)
    switch prediction.content {
    case .probe where !recall, .recall where recall: break
    default: Issue.record("The selected mechanic must shape the teacher question.")
    }

    _ = try await backend.submit(
      id, id: .init(UUID()), action: answer(prediction.content, recall: recall, reading: nil))
    let checking = try await settled(backend, id)
    let check = try #require(pending(checking))
    let checkTag = try #require(check.tag)
    #expect(checkTag.kind == .check, "checks follow the teaching")
    #expect(maps(checking).count == maps(planned).count, "answers do not rewrite the map")
    let reading = "I read the single-flight section first."
    _ = try await backend.submit(
      id, id: .init(UUID()), action: answer(check.content, recall: recall, reading: reading))
    let finished = try await settled(backend, id)
    #expect(pending(finished) == nil)
    #expect(finished.phase == .teach)
    let savedCheck = try #require(finished.history.first { $0.id == check.content.id.value })
    switch savedCheck {
    case .question(_, _, .probe(_, _, _, _, _, let thoughts)?, .probe?, let tag?),
         .question(_, _, .recall(_, _, let thoughts)?, .recall?, let tag?):
      #expect(thoughts == reading, "reading thoughts are their own saved channel")
      #expect(tag == checkTag)
    default: Issue.record("Expected the authoritative saved check and reveal.")
    }
    #expect(finished.history.count > checking.history.count)
    // Earlier history, keys and tags survive; resume sends nothing.
    for earlier in checking.history where earlier.id != check.content.id.value {
      #expect(finished.history.contains(earlier))
    }
    let reopened = try await backend.open(id)
    #expect(reopened.history == finished.history)
    #expect(reopened.revision == finished.revision)
    #expect(reopened.standing == finished.standing)
    let afterResume = try await settled(backend, id)
    #expect(afterResume.revision == finished.revision)
  }

  @Test(
    .enabled(if: ProcessInfo.processInfo.environment["LH_SWIFT_INTEGRATION"] == "1"),
    .timeLimit(.minutes(2))
  )
  func readingASpecNeverChoosesButAnExplicitUseLabAssociatesOnceAndReplaysSafely() async throws {
    let backend = try await connect()
    let id = try await probeToPlan(backend, recall: false)
    #expect(try await backend.open(id).lab == nil)

    _ = try await backend.submit(
      id, id: .init(UUID()), action: .message("LAB_BRIDGE_FIXTURE"))
    let recommended = try await settled(backend, id)
    let read = recommended.history.compactMap { item -> LabMaterial? in
      if case .labMaterial(_, let material) = item { return material }
      return nil
    }
    #expect(read.contains { $0.lab == "cache-stampede" && $0.source == .read })
    #expect(!read.contains { $0.source == .chosen }, "a recommendation is not a choice")
    #expect(recommended.lab == nil, "reading and recommending never associate a lab")

    let command = CommandID(UUID())
    let choice = SessionAction.useLab("cache-stampede")
    #expect(try await backend.commandAccepted(id, id: command, action: choice) == false)
    _ = try await backend.submit(id, id: command, action: choice)
    let chosen = try await settled(backend, id)
    #expect(chosen.id == id, "the session keeps its stable identity")
    #expect(chosen.lab == "cache-stampede")
    #expect(chosen.mode == .teacher)
    let supplied = chosen.history.compactMap { item -> LabMaterial? in
      if case .labMaterial(_, let material) = item, material.source == .chosen { return material }
      return nil
    }
    #expect(supplied.count == 1)
    #expect(supplied.first?.text.contains("cache-stampede") == true)
    #expect(chosen.title == recommended.title)
    #expect(try await backend.commandAccepted(id, id: command, action: choice))

    // The same command replays its receipt: no second material, no second turn.
    _ = try await backend.submit(id, id: command, action: choice)
    let replayed = try await backend.open(id)
    #expect(replayed.history == chosen.history)
    #expect(replayed.revision == chosen.revision)
    await #expect(throws: ConnectionFailure.self) {
      _ = try await backend.submit(id, id: command, action: .useLab("another-lab"))
    }
    // Choosing the already-chosen lab again is a no-op, not a second association.
    _ = try await backend.submit(id, id: .init(UUID()), action: choice)
    let again = try await backend.open(id)
    #expect(again.history == chosen.history)
    #expect(again.lab == "cache-stampede")
    let catalog = try await backend.catalog()
    #expect(catalog.learningSessions.contains { $0.id == id })
    #expect(catalog.labs.flatMap(\.sessions).contains { $0.id == id } == false)
  }

  // MARK: - Helpers

  /// Starts goal-first learning, answers the probe, and returns once the teacher has
  /// proposed the map (the automatic handoff runs inside one live turn).
  private func probeToPlan(_ backend: BackendConnection, recall: Bool) async throws -> SessionID {
    let id = try await backend.createLearning(recall: recall, createID: UUID())
    _ = try await backend.submit(
      id, id: .init(UUID()), action: .message("I want to understand cache stampedes."))
    var snapshot = try await settled(backend, id)
    for _ in 0..<6 where maps(snapshot).isEmpty {
      guard let question = pending(snapshot) else { break }
      _ = try await backend.submit(
        id, id: .init(UUID()), action: answer(question.content, recall: recall, reading: nil))
      snapshot = try await settled(backend, id)
    }
    #expect(!maps(snapshot).isEmpty, "the teacher proposes a map after the probe concludes")
    return id
  }

  private func answer(_ question: QuestionPresentation, recall: Bool, reading: String?)
    -> SessionAction
  {
    switch question {
    case .probe(_, _, _, let choices, _):
      return .answer(question.id, .submit(
        values: choices.prefix(1).map(\.value), dontKnow: false, text: nil, other: nil,
        confidence: 70, thinking: nil, thinkingWhileReading: reading))
    case .recall:
      return .answer(question.id, .submit(
        values: [], dontKnow: false, text: "Concurrent misses should share one database read.",
        other: nil, confidence: nil, thinking: nil, thinkingWhileReading: reading))
    case .ask:
      return .answer(question.id, .skip)
    }
  }

  private func pending(_ snapshot: SessionSnapshot)
    -> (content: QuestionPresentation, tag: TeachingTag?)?
  {
    for item in snapshot.history {
      if case .question(_, let content, nil, nil, let tag) = item { return (content, tag) }
    }
    return nil
  }

  private func taggedQuestions(_ snapshot: SessionSnapshot) -> [TeachingTag] {
    snapshot.history.compactMap { item in
      if case .question(_, _, _, _, let tag?) = item { return tag }
      return nil
    }
  }

  private func maps(_ snapshot: SessionSnapshot) -> [LearningMap] {
    snapshot.history.compactMap { item in
      if case .plan(_, let map) = item { return map }
      return nil
    }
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
