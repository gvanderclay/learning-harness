import Connection
import Testing

@testable import Session

@Suite(.serialized)
@MainActor
struct SessionReadingEmptyStateTests {
  @Test(.timeLimit(.minutes(1)))
  func invitationWaitsForAnIdleEmptySessionAndNeverDuplicatesWorkOrRecovery() async throws {
    let fixture = OffscreenReadingHost()
    defer { fixture.close() }
    #expect(SessionReadingView.emptySessionHint(fixture.model) == nil,
            "The development-only no-session path has no goal field to point to")
    let id = SessionID(String(repeating: "a", count: 32))
    fixture.sink.yield(.restored(.init(
      id: id, lab: nil, revision: 0, history: [], phase: .probe,
      continuation: nil, mode: .teacher
    )))
    let opening = Task { try await fixture.model.open(id) }
    try await fixture.wait("Opening session") { fixture.model.isConnecting }
    #expect(SessionReadingView.emptySessionHint(fixture.model) == nil)
    fixture.sink.yield(.ended(revision: 0, continuation: nil))
    try await opening.value
    #expect(SessionReadingView.emptySessionHint(fixture.model) != nil)

    fixture.sink.yield(.started(TurnID("first-reply")))
    try await fixture.wait("Tutor thinking before its first token") { fixture.model.isRunning }
    #expect(SessionReadingView.emptySessionHint(fixture.model) == nil)
    #expect(SessionView.status(fixture.model, connectingShown: false) == "Tutor is working…")

    fixture.sink.yield(.ended(revision: 0, continuation: TurnID("first-reply"),
                              recovery: .aborted(TurnID("first-reply"))))
    try await fixture.wait("Stopped reply recovery") { fixture.model.replyAborted }
    #expect(SessionReadingView.emptySessionHint(fixture.model) == nil)
  }

  @Test(.timeLimit(.minutes(1)))
  func aSavedOpeningAlreadyGivesTheReaderContext() async throws {
    let fixture = OffscreenReadingHost()
    defer { fixture.close() }
    try await fixture.open(history: [
      .text(id: "goal", author: .learner, text: "Understand replication", failed: false)
    ], mode: .teacher)
    #expect(SessionReadingView.emptySessionHint(fixture.model) == nil)
  }
}
