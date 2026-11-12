import AppKit
import Connection
import Foundation
import Testing

@testable import Session

@MainActor
struct QueuedSteeringTests {
  @Test func waitingLinesFollowSavedEventsAndNeverChangeLiveness() {
    let steer = QueuedSteer(id: "input:s1", text: "Focus on expiry")
    var state = SessionState()
    state.apply(.restored(.init(id: SessionID("s"), revision: 1, history: [],
                                phase: .probe, continuation: nil, queuedSteers: [steer])))
    state.apply(.started(TurnID("t")))
    state.apply(.queuedSteers(revision: 2, steers: []))
    #expect(state.queuedSteers.isEmpty)
    #expect(state.isRunning)
    state.apply(.queuedSteers(revision: 1, steers: [steer]))
    #expect(state.queuedSteers.isEmpty, "stale queue events cannot resurrect dismissed input")
    state.apply(.queuedSteers(revision: 3, steers: [steer]))
    state.apply(.saved(revision: 4, item: .text(id: steer.id, author: .learner,
                                                text: steer.text, failed: false)))
    #expect(state.queuedSteers.isEmpty, "the delivered message replaces its waiting line")
    #expect(state.history.count == 1)
    #expect(state.isRunning)
  }

  @Test func composerQueuesDuringWorkAndPendingCardStillWins() async throws {
    let backend = SteeringBackend()
    let model = SessionModel(transport: backend.transport)
    defer { model.close() }
    try await model.open(SessionID("s"))
    #expect(model.isRunning)
    #expect(model.canSend)
    model.draft = "Focus on expiry"
    try await model.send(model.draft)
    #expect(model.draft.isEmpty)
    #expect(model.queuedSteers.map(\.text) == ["Focus on expiry"])
    #expect(model.entries.isEmpty)
    #expect(model.isRunning)
    let steer = try #require(model.queuedSteers.first)
    try await model.dismissSteer(steer.id)
    #expect(model.queuedSteers.isEmpty)
    #expect(model.isRunning)
    let commands = await backend.actions
    #expect(commands.map(\.1) == [.message("Focus on expiry"), .dismissSteer(steer.id)])
    model.apply(.question(.recall(id: QuestionID("q"), text: "Recall", details: nil)))
    #expect(model.hasOpenQuestion)
    #expect(!model.canSend)
  }

  @Test func uncertainDismissalChecksTheExactCommandWithoutPostingAgain() async throws {
    let backend = SteeringBackend()
    let model = SessionModel(transport: backend.transport)
    defer { model.close() }
    try await model.open(SessionID("s"))
    try await model.send("Focus")
    let steer = try #require(model.queuedSteers.first)
    await backend.loseNextResponse()
    await #expect(throws: (any Error).self) { try await model.dismissSteer(steer.id) }
    #expect(model.hasPendingCommand)
    #expect(!model.canSend && !model.canDismissSteer)
    try await model.retryPending()
    #expect(!model.hasPendingCommand)
    #expect(model.queuedSteers.isEmpty)
    #expect(await backend.actions.count == 2, "a saved receipt reconciles without another POST")
  }
}

@Suite(.serialized)
@MainActor
struct QueuedSteeringViewTests {
  @Test(.timeLimit(.minutes(1)))
  func runningComposerAndDismissControlExistInTheProductionView() async throws {
    OffscreenReadingHost.requestAccessibilityTree()
    let host = OffscreenReadingHost()
    defer { host.close() }
    try await host.open(history: [])
    host.sink.yield(.started(TurnID("turn")))
    host.sink.yield(.queuedSteers(revision: 1, steers: [
      .init(id: "input:s1", text: String(repeating: "Focus on expiry ", count: 40)),
    ]))
    try await host.wait("Running composer and saved waiting line") {
      host.model.isRunning && host.model.queuedSteers.count == 1 &&
        host.descendants(of: NSTextField.self).contains {
          $0.placeholderString == "Message the tutor’s next step" && $0.isEnabled
        }
    }
    try await host.wait("Saved waiting line dismiss control") {
      (try? host.accessibilityElement("Dismiss queued message")) != nil
    }
    let dismiss = try host.accessibilityElement("Dismiss queued message")
    #expect(dismiss.value(forKey: "accessibilityEnabled") as? Bool == true)
    #expect(!host.window.isVisible)
  }
}

private actor SteeringBackend {
  var actions: [(CommandID, SessionAction)] = []
  var queued: [QueuedSteer] = []
  var revision = 1
  var lose = false

  func loseNextResponse() { lose = true }

  func watch(_ id: SessionID) -> AsyncThrowingStream<SessionUpdate, any Error> {
    let (stream, sink) = AsyncThrowingStream<SessionUpdate, any Error>.makeStream()
    sink.yield(.restored(.init(id: id, revision: revision, history: [], phase: .probe,
                               continuation: nil, queuedSteers: queued)))
    sink.yield(.started(TurnID("turn")))
    return stream
  }

  func submit(_ id: CommandID, _ action: SessionAction) throws -> Acceptance {
    actions.append((id, action))
    revision += 1
    switch action {
    case .message(let text): queued.append(.init(id: "input:\(id.value)", text: text))
    case .dismissSteer(let target): queued.removeAll { $0.id == target }
    default: throw ConnectionFailure.invalidResponse
    }
    if lose {
      lose = false
      throw URLError(.networkConnectionLost)
    }
    return Acceptance(command: id, revision: revision)
  }

  nonisolated var transport: SessionTransport {
    SessionTransport(watch: { await self.watch($0) },
                     submit: { _, id, action in try await self.submit(id, action) },
                     abort: { _ in },
                     commandAccepted: { _, id, action in
                       await self.actions.contains { $0.0 == id && $0.1 == action }
                     })
  }
}
