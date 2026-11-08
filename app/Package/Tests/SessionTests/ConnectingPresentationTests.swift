import AppKit
import Connection
import Testing

@testable import Session

/// A normal open reads as connecting; only a dropped or failed connection reads as disconnected.
@Suite(.serialized)
@MainActor
struct ConnectingPresentationTests {
  @Test(.timeLimit(.minutes(1)))
  func openingSaysConnectingThenADropSaysDisconnected() async throws {
    let fixture = OffscreenReadingHost()
    defer { fixture.close() }
    let id = SessionID(String(repeating: "a", count: 32))
    fixture.sink.yield(.restored(.init(
      id: id, lab: nil, revision: 0, history: [], phase: .probe,
      continuation: nil, mode: .teacher
    )))
    // The snapshot has arrived but no lifecycle yet, so the open is still in flight.
    let opening = Task { try await fixture.model.open(id) }
    try await fixture.wait("Connecting composer") {
      fixture.descendants(of: NSTextField.self).contains {
        $0.placeholderString == "Connecting…" && !$0.isEnabled
      }
    }
    #expect(fixture.model.isConnecting)
    #expect(status(fixture) == "Connecting…")
    // A quick open shows nothing before the delay, rather than flashing a status.
    #expect(status(fixture, shown: false) == nil)
    #expect(SessionView.prompt(fixture.model, connectingShown: false) == "Message the tutor")
    #expect(fixture.model.canSend == false)
    #expect(fixture.model.labChoiceBlock == "Wait for the session to connect.")

    fixture.sink.yield(.ended(revision: 0, continuation: nil))
    try await opening.value
    try await fixture.wait("Connected composer") {
      fixture.descendants(of: NSTextField.self).contains {
        $0.placeholderString == "Message the tutor" && $0.isEnabled
      }
    }
    #expect(fixture.model.isConnecting == false)
    #expect(status(fixture) == nil)

    fixture.sink.finish()
    try await fixture.wait("Disconnected composer") {
      fixture.descendants(of: NSTextField.self).contains {
        $0.placeholderString == "Reconnect to continue" && !$0.isEnabled
      }
    }
    #expect(fixture.model.isConnecting == false)
    #expect(status(fixture) == "Disconnected — reconnect to continue.")
    #expect(fixture.model.canSend == false)
  }

  @Test(.timeLimit(.minutes(1)))
  func anOpenThatFailsSaysDisconnected() async throws {
    let fixture = OffscreenReadingHost()
    defer { fixture.close() }
    let id = SessionID(String(repeating: "a", count: 32))
    fixture.sink.yield(.restored(.init(
      id: id, lab: nil, revision: 0, history: [], phase: .probe,
      continuation: nil, mode: .teacher
    )))
    fixture.sink.finish()
    await #expect(throws: ConnectionFailure.self) { try await fixture.model.open(id) }
    try await fixture.wait("Disconnected composer") {
      fixture.descendants(of: NSTextField.self).contains {
        $0.placeholderString == "Reconnect to continue" && !$0.isEnabled
      }
    }
    #expect(fixture.model.isConnecting == false)
    #expect(status(fixture) == "Disconnected — reconnect to continue.")
    #expect(fixture.model.labChoiceBlock == "Reconnect to continue.")
  }

  private func status(_ fixture: OffscreenReadingHost, shown: Bool = true) -> String? {
    SessionView.status(fixture.model, connectingShown: shown)
  }
}
