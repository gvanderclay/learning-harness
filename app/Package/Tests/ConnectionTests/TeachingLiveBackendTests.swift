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
    let closing = try #require(pending(finished))
    #expect(closing.tag == nil)
    #expect(stem(closing.content) == "What would you like next: review, go deeper, or stop?")
    #expect(finished.recovery == .none)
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
  }

  @Test(
    .enabled(if: ProcessInfo.processInfo.environment["LH_SWIFT_INTEGRATION"] == "1"),
    .timeLimit(.minutes(2)), arguments: [false, true]
  )
  func measuredRunRestoresLiteralEvidenceAndAnAuthoritativeTransferAnswer(recall: Bool)
    async throws
  {
    let backend = try await connect()
    let id = try await probeToPlan(
      backend, recall: recall, goal: "MEASURED_RUN_FIXTURE: understand cache stampedes.")
    _ = try await backend.submit(
      id, id: .init(UUID()), action: .message("That route fits. Go ahead."))
    let recommended = try await settled(backend, id)
    #expect(recommended.lab == nil)
    #expect(pending(recommended) == nil)
    #expect(recommended.history.contains {
      if case .labMaterial(_, let material) = $0 {
        return material.lab == "cache-stampede" && material.source == .read
      }
      return false
    })

    _ = try await backend.submit(
      id, id: .init(UUID()), action: .useLab("cache-stampede"))
    let predicting = try await settled(backend, id)
    #expect(predicting.lab == "cache-stampede")
    let prediction = try #require(pending(predicting))
    #expect(prediction.tag == nil, "run forecasts use the existing ungraded text tool")
    #expect(stem(prediction.content)
      .contains("an outcome (number or yes/no), confidence % and because"))
    let forecast = recall
      ? "Yes: at most one fetch per process per expiry; confidence 73%; because callers share a promise."
      : "1 fetch per process per expiry; confidence 73%; because callers share a promise.\n*This is my forecast*, not a result."
    let predictionCommand = CommandID(UUID())
    let predictionAction = textAnswer(prediction.content, forecast)
    _ = try await backend.submit(id, id: predictionCommand, action: predictionAction)
    let waiting = try await settled(backend, id)
    expectTextAnswer(waiting, prediction.content, forecast)
    #expect(pending(waiting) == nil, "the learner now runs externally")
    #expect(waiting.history.contains {
      if case .text(_, .tutor, let text, _) = $0 {
        return text.contains("just run-k6") && text.contains("/scripts/load.ts")
      }
      return false
    })
    try await expectReopen(backend, waiting)
    #expect(try await backend.commandAccepted(id, id: predictionCommand, action: predictionAction))
    _ = try await backend.submit(id, id: predictionCommand, action: predictionAction)
    let replayed = try await settled(backend, id)
    #expect(replayed.history == waiting.history, "replay adds no second answer or turn")
    #expect(replayed.revision == waiting.revision)

    let summary = "Synthetic fixture run: p50 6 ms, p99 12 ms, errors 0%. Fetch logs not supplied yet."
    _ = try await backend.submit(id, id: .init(UUID()), action: .message(summary))
    let incomplete = try await settled(backend, id)
    #expect(incomplete.history.contains {
      if case .text(_, .learner, summary, false) = $0 { true } else { false }
    })
    let missing = try #require(pending(incomplete))
    #expect(stem(missing.content) ==
      "The latency summary alone cannot establish one database fetch per expiry. Please bring the event-1 fetch log excerpt and its observation window; until then that claim is not measured.")
    try await expectReopen(backend, incomplete)

    let logs = "Synthetic fixture logs; UTC 12:00:00–12:00:11:\n12:00:00 event:1 database fetch starting\n12:00:05 event:1 database fetch starting\n12:00:10 event:1 database fetch starting"
    _ = try await backend.submit(id, id: .init(UUID()), action: textAnswer(missing.content, logs))
    let discussing = try await settled(backend, id)
    expectTextAnswer(discussing, missing.content, logs)
    let gap = try #require(pending(discussing))
    #expect(stem(gap.content) ==
      "Using the supplied evidence, explain the gap (or no gap) between your prediction and the observed result. What does your because account for, and what remains unmeasured?")
    #expect(taggedQuestions(discussing).isEmpty, "transfer waits for the learner's gap explanation")
    let explanation = "No observed gap in this window: three spaced starts fit my because. These logs do not establish other processes or peak connections."
    _ = try await backend.submit(
      id,
      id: .init(UUID()),
      action: textAnswer(gap.content, explanation))
    let checking = try await settled(backend, id)
    expectTextAnswer(checking, gap.content, explanation)
    let transfer = try #require(pending(checking))
    let tag = TeachingTag(nodeID: "shared", kind: .check)
    #expect(transfer.tag == tag, "the native reveal gate receives a check, not a prediction")
    #expect(stem(transfer.content) ==
      "Two API processes each keep a separate in-memory single-flight promise. Both miss the same key at once. What can this guard establish?")
    #expect(checking.phase == .teach)
    #expect(checking.standing?.position == "shared")
    try await expectReopen(backend, checking)

    let reading = "Separate process memory cannot share this promise."
    let response = "At most one in-flight fetch per process for that key."
    let action: SessionAction
    switch transfer.content {
    case .probe(_, _, _, let choices, _) where recall == false:
      #expect(choices.contains { $0.value == "local" })
      action = .answer(transfer.content.id, .submit(
        values: ["local"], dontKnow: false, text: nil, other: nil, confidence: 90,
        thinking: nil, thinkingWhileReading: reading))
    case .recall where recall:
      action = .answer(transfer.content.id, .submit(
        values: [], dontKnow: false, text: response, other: nil, confidence: nil,
        thinking: nil, thinkingWhileReading: reading))
    default:
      Issue.record("Transfer must use the session's selected teaching mechanic.")
      return
    }
    _ = try await backend.submit(id, id: .init(UUID()), action: action)
    let finished = try await settled(backend, id)
    let closing = try #require(pending(finished))
    #expect(closing.tag == nil)
    #expect(stem(closing.content) == "What would you like next: review, go deeper, or stop?")
    #expect(finished.recovery == .none)
    let saved = try #require(finished.history.first { $0.id == transfer.content.id.value })
    switch saved {
    case .question(_, _, let answer?, .probe(let correct, let why)?, let savedTag?):
      #expect(answer == .probe(
        values: ["local"], dontKnow: false, confidence: 90, correct: true,
        thinking: nil, readingThinking: reading))
      #expect(correct == ["local"])
      #expect(why.contains("coalescing is process-local"))
      #expect(savedTag == tag)
    case .question(_, _, let answer?, .recall(let committed)?, let savedTag?):
      #expect(answer == .recall(text: response, thinking: nil, readingThinking: reading))
      #expect(committed.contains("separate processes do not share an in-memory promise"))
      #expect(savedTag == tag)
    default: Issue.record("Expected the backend's authoritative answer and reveal.")
    }
    for earlier in checking.history where earlier.id != transfer.content.id.value {
      #expect(finished.history.contains(earlier))
    }
    #expect(finished.history.contains {
      if case .text(_, .tutor, let text, _) = $0 {
        return text.contains("The measured-run exchange is saved.")
      }
      return false
    })
    try await expectReopen(backend, finished)
  }

  // MARK: - Helpers

  private func stem(_ question: QuestionPresentation) -> String {
    switch question {
    case .probe(_, let text, _, _, _), .recall(_, let text, _), .ask(_, let text, _, _, _): text
    }
  }

  private func textAnswer(_ question: QuestionPresentation, _ text: String) -> SessionAction {
    .answer(question.id, .submit(
      values: [], dontKnow: false, text: text, other: nil, confidence: nil,
      thinking: nil, thinkingWhileReading: nil))
  }

  private func expectTextAnswer(
    _ snapshot: SessionSnapshot, _ question: QuestionPresentation, _ text: String
  ) {
    #expect(snapshot.history.contains(.question(
      id: question.id, content: question,
      answer: .ask(values: [], text: text, other: nil, thinking: nil),
      reveal: RevealPresentation.none, tag: nil)))
  }

  private func expectReopen(
    _ backend: BackendConnection,
    _ snapshot: SessionSnapshot
  ) async throws {
    let reopened = try await backend.open(snapshot.id)
    #expect(reopened.history == snapshot.history)
    #expect(reopened.revision == snapshot.revision)
    #expect(reopened.lab == snapshot.lab)
    #expect(reopened.standing == snapshot.standing)
    let watched = try await settled(backend, snapshot.id)
    #expect(watched.history == snapshot.history)
    #expect(watched.revision == snapshot.revision, "open/watch never starts a tutor turn")
  }

  /// Starts goal-first learning, answers the probe, and returns once the teacher has
  /// proposed the map (the automatic handoff runs inside one live turn).
  @Test(
    .enabled(if: ProcessInfo.processInfo.environment["LH_SWIFT_INTEGRATION"] == "1"),
    .timeLimit(.minutes(2))
  )
  func savedLearningStartsSeparatePracticeWithPrivateCommitmentHintsRevealAndFreshRetest(
  ) async throws {
    let backend = try await connect()
    let source = try await probeToPlan(backend, recall: false)
    let createID = UUID()
    let practice = try await backend.createLearning(recall: false, createID: createID,
                                                    practiceFrom: source)
    #expect(practice != source)
    #expect(try await backend.createLearning(recall: false, createID: createID,
                                             practiceFrom: source) == practice)
    #expect(try await backend.open(practice).phase == .practice)
    let command = CommandID(UUID())
    _ = try await backend.submit(practice, id: command, action: .message("Start practice"))
    _ = try await backend.submit(practice, id: command, action: .message("Start practice"))
    let posed = try await settled(backend, practice)
    let problems = posed.history.compactMap { item -> String? in
      if case .practiceProblem(_, let statement) = item { return statement }
      return nil
    }
    #expect(problems.count == 1)
    #expect(!posed.history.contains { if case .practiceConclusion = $0 { true } else { false } })
    #expect(!String(describing: posed.history).contains("SYNTHETIC PRIVATE PRACTICE SOLUTION"))
    _ = try await backend.submit(practice, id: .init(UUID()), action: .message("A hint please"))
    let hinted = try await settled(backend, practice)
    #expect(!hinted.history.contains { if case .practiceConclusion = $0 { true } else { false } })
    _ = try await backend.submit(
      practice,
      id: .init(UUID()),
      action: .message("Share the in-flight promise"))
    let paused = try await settled(backend, practice)
    let result = try #require(paused.history.compactMap { item -> PracticeConclusion? in
      if case .practiceConclusion(_, let conclusion) = item { return conclusion }
      return nil
    }.first)
    #expect(result.solution.contains("SYNTHETIC PRIVATE PRACTICE SOLUTION"))
    #expect(result.rung == "R1")
    #expect(result.retest)
    #expect(paused.history.filter { if case .practiceProblem = $0 { true } else { false } }
      .count == 1)
    #expect(try await backend.open(practice).history == paused.history)
    _ = try await backend.submit(practice, id: .init(UUID()), action: .message("Next problem"))
    let retested = try await settled(backend, practice)
    let fresh = retested.history.compactMap { item -> String? in
      if case .practiceProblem(_, let statement) = item { return statement }
      return nil
    }
    #expect(fresh.count == 2)
    #expect(fresh[0] != fresh[1])
    #expect(try await backend.open(source).phase == .plan)
  }

  private func probeToPlan(
    _ backend: BackendConnection, recall: Bool,
    goal: String = "I want to understand cache stampedes."
  ) async throws -> SessionID {
    let id = try await backend.createLearning(recall: recall, createID: UUID())
    _ = try await backend.submit(
      id, id: .init(UUID()), action: .message(goal))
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
