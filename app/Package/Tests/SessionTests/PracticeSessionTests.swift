import Connection
import Foundation
import Testing
@testable import Session

@MainActor
struct PracticeSessionTests {
  private let id = SessionID("learning_" + String(repeating: "a", count: 32))
  private let conclusion = PracticeConclusion(problemID: "p", outcome: "solvedWithHints",
                                              verdict: "You shared the outstanding fetch.",
                                              solution: "COMMITTED SOLUTION",
                                              mode: "recall", targets: ["share"], rung: "R1",
                                              missClass: "cue", retest: true)

  private func open(_ history: [ConversationItem]) async throws -> SessionModel {
    let model = SessionModel(transport: .init(watch: { session in
      AsyncThrowingStream { sink in
        sink.yield(.restored(.init(id: session, revision: 4, history: history,
                                   phase: .practice, continuation: nil)))
        sink.yield(.ended(revision: 4, continuation: nil, phase: .practice))
      }
    }, submit: { _, _, _ in throw ConnectionFailure.invalidResponse }, abort: { _ in }))
    try await model.open(id)
    return model
  }

  @Test func thinkingAndHintsKeepTheProblemActiveUntilAnAuthoritativeConclusion() async throws {
    let model = try await open([
      .practiceProblem(id: "p", statement: "A fresh case"),
      .text(id: "t", author: .learner, text: "I am stuck", failed: false),
      .text(id: "h", author: .tutor, text: "What is already running?", failed: false),
    ])
    defer { model.close() }
    #expect(model.phase == .practice)
    #expect(model.activePracticeProblem == "p")
    #expect(model.canSend)
    #expect(!model.canStartPractice)
    #expect(!model.canUseLab)
    #expect(model.reading.sections[1].blocks[0].kind == .thinking)
    #expect(!String(describing: model.reading.sections).contains("COMMITTED SOLUTION"))
    model.apply(.saved(revision: 5, item: .practiceConclusion(id: "c", conclusion: conclusion)))
    #expect(model.activePracticeProblem == nil)
    #expect(model.canSend, "The pause belongs to the learner, not an automatic next turn.")
    #expect(String(describing: model.reading.sections).contains("COMMITTED SOLUTION"))
    #expect(String(describing: model.reading.sections).contains("Solved with hints"))
    model.apply(.started(TurnID("turn:next")))
    #expect(model.canSend, "A message while the tutor works queues (decisions.md §35).")
    #expect(model.isRunning)
    model.apply(.saved(revision: 6, item: .practiceProblem(id: "new", statement: "A new surface")))
    model.apply(.ended(revision: 6, continuation: nil, phase: .practice))
    #expect(model.activePracticeProblem == "new")
  }

  @Test func onlyAReadyLearningSessionWithASavedPlanOffersPractice() async throws {
    let model = try await open([])
    defer { model.close() }
    model.apply(.restored(.init(id: id, revision: 1, history: [], phase: .plan, continuation: nil)))
    model.apply(.ended(revision: 1, continuation: nil, phase: .plan))
    #expect(!model.canStartPractice)
    model.apply(.saved(revision: 2, item: .plan(id: "map", map: .init(version: 1,
                                                                      nodes: [.init(id: "a",
                                                                                    title: "A")],
                                                                      edges: []))))
    #expect(model.canStartPractice)
    model.apply(.started(TurnID("turn:running")))
    #expect(!model.canStartPractice)
  }
}
