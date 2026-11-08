import Connection
import Foundation
import Testing

@testable import Session

@MainActor
struct SessionWindowPresentationTests {
  private let id = SessionID(String(repeating: "a", count: 32))

  @Test(arguments: [
    (nil, "cache-stampede", "cache-stampede"),
    ("Learn cache coalescing", "cache-stampede", "Learn cache coalescing"),
    ("  Learn\n\tcache   coalescing  ", nil, "Learn cache coalescing"),
    (nil, nil, "Learning"),
    (String(repeating: "🧑🏽‍💻", count: 90), nil, String(repeating: "🧑🏽‍💻", count: 79) + "…"),
  ] as [(String?, String?, String)])
  func windowTitleUsesAShortSingleLineGoalOrLab(
    goal: String?, lab: String?, expected: String
  ) {
    let model = SessionModel(transport: .init(
      watch: { _ in AsyncThrowingStream { $0.finish() } },
      submit: { _, _, _ in throw ConnectionFailure.invalidResponse }, abort: { _ in }
    ))
    model.apply(.restored(.init(
      id: id, lab: lab, revision: 0, history: [], phase: .probe,
      continuation: nil, title: goal, mode: .teacher
    )))
    #expect(model.windowTitle == expected)
    #expect(model.title == goal ?? lab ?? "Learning", "Only the window presentation is shortened")
  }

  @Test(arguments: [
    "aborted",
    "interrupted",
    "failed",
    "running",
    "disconnected",
    "question",
    "assessment",
    "pending"
  ])
  func stoppedReplyMenuKeepsTheExistingContinueGates(state: String) async throws {
    let turn = TurnID("reply")
    let (stream, sink) = AsyncThrowingStream<SessionUpdate, any Error>.makeStream()
    defer { sink.finish() }
    let model = SessionModel(transport: .init(
      watch: { _ in stream },
      submit: { _, _, _ in throw URLError(.networkConnectionLost) }, abort: { _ in }
    ))
    defer { model.close() }
    let history: [ConversationItem] = state == "question" ? [
      .question(
        id: QuestionID("q"),
        content: .recall(id: QuestionID("q"), text: "Why?", details: nil),
        answer: nil,
        reveal: nil
      ),
    ] : []
    sink.yield(.restored(.init(
      id: id, lab: nil, revision: 0, history: history,
      phase: state == "assessment" ? .plan : .probe, continuation: nil,
      mode: state == "assessment" ? .assessmentOnly : .teacher
    )))
    sink.yield(.ended(revision: 0, continuation: nil))
    try await model.open(id)
    if state == "pending" {
      await #expect(throws: URLError.self) { try await model.send("Keep my exact command") }
      #expect(model.hasPendingCommand)
    }
    let recovery: SessionRecovery = switch state {
    case "interrupted": .interrupted(turn)
    case "failed": .failed(turn)
    default: .aborted(turn)
    }
    model.apply(.ended(revision: 0, continuation: turn, recovery: recovery))
    if state == "running" { model.apply(.started(turn)) }
    if state == "disconnected" { model.close() }
    #expect(model.canContinueStoppedReply == (state == "aborted"))
  }
}
