import Connection
import Foundation
import Testing
@testable import Session

private actor RecoveryLatch {
  private var entered = false
  private var enteredWaiter: CheckedContinuation<Void, Never>?
  private var releaseWaiter: CheckedContinuation<Void, Never>?

  func suspend() async {
    await withCheckedContinuation {
      releaseWaiter = $0
      entered = true
      enteredWaiter?.resume()
      enteredWaiter = nil
    }
  }
  func waitUntilEntered() async {
    if entered { return }
    await withCheckedContinuation { enteredWaiter = $0 }
  }
  func release() {
    releaseWaiter?.resume()
    releaseWaiter = nil
  }
}

@MainActor
struct LabEntryRecoveryGateTests {
  @Test(.timeLimit(.minutes(1)), arguments: [false, true], [false, true])
  func developmentTransactionsCannotCompeteWithStartupRecovery(
    suspendBeforeOpen: Bool, cancelRecovery: Bool
  ) async throws {
    let backend = EntryBackend()
    let latch = RecoveryLatch()
    let lab = "real-catalog-id"
    let createID = UUID()
    let id = try SessionID.forCreation(lab: lab, createID: createID)
    let intent = LabEntryMemory.StartIntent(lab: lab, mechanics: .recall, text: "Saved opening",
                                            createID: createID, commandID: UUID(),
                                            session: id.value)
    var memory = LabEntryMemory(pending: intent)
    let persistence = LabEntryPersistence(read: { _ in memory },
                                          write: { _, next in memory = next })
    var transport = backend.transport
    transport.accepted = { session, command, action in
      if !suspendBeforeOpen { await latch.suspend() }
      return try await backend.check(session, command, action)
    }
    var opened: [SessionID] = []
    let entry = LabEntryModel(transport: transport, persistence: persistence, open: {
      if suspendBeforeOpen { await latch.suspend() }
      // Deliberately return even if cancelled: the model must check before publishing
      // the handoff or clearing its intent, not rely only on transport cooperation.
      if !Task.isCancelled { opened.append($0) }
    })
    #expect(entry.canUseDevelopmentControls == false, "Not-yet-loaded is unknown.")
    let recovery = Task { await entry.load() }
    await latch.waitUntilEntered()
    #expect(entry.busy)
    #expect(entry.canUseDevelopmentControls == false)
    // These are the actual transaction boundary used by BOTH create and open in
    // SessionWindow, not assertions on a disabled native button.
    await #expect(throws: ConnectionFailure.self) {
      try await entry.performDevelopmentAction {
        let competing = try await backend.create("other-lab", .choice, UUID())
        opened.append(competing)
        _ = try await backend.submit(competing, .init(UUID()), .message("Must not send"))
      }
    }
    await #expect(throws: ConnectionFailure.self) {
      try await entry.performDevelopmentAction { opened.append(.init(String(repeating: "c",
                                                                            count: 32))) }
    }
    #expect(await backend.creates.isEmpty)
    #expect(opened.isEmpty)
    if cancelRecovery { recovery.cancel() }
    await latch.release()
    await recovery.value
    #expect(await backend.creates.isEmpty)
    #expect(await backend.sends.count == (suspendBeforeOpen ? 1 : (cancelRecovery ? 0 : 1)))
    if cancelRecovery {
      #expect(entry.showingSession == false)
      #expect(memory.pending?.commandID == intent.commandID)
      #expect(entry.canUseDevelopmentControls == false)
      await #expect(throws: ConnectionFailure.self) {
        try await entry
          .performDevelopmentAction { Issue.record("An unfinished start is still locked.") }
      }
    } else {
      #expect(opened == [id])
      #expect(entry.showingSession)
      #expect(memory.pending == nil)
      #expect(entry.canUseDevelopmentControls)
      try await entry.performDevelopmentAction {
        opened.append(.init(String(repeating: "c", count: 32)))
      }
      #expect(opened.count == 2, "Normal development access returns after recovery.")
    }
  }

  @Test(.timeLimit(.minutes(1)))
  func developmentTransactionHoldsEntryGateUntilItsOpenFinishes() async throws {
    let backend = EntryBackend()
    let latch = RecoveryLatch()
    let entry = LabEntryModel(transport: backend.transport,
                              persistence: .init(read: { _ in .init() }, write: { _, _ in }),
                              open: { _ in
                                Issue.record("Entry must not steal the development handoff.") })
    await entry.load()
    let lab = try #require(entry.catalog?.labs.first)
    let development = Task {
      try await entry.performDevelopmentAction { await latch.suspend() }
    }
    await latch.waitUntilEntered()
    entry.select(lab)
    await entry.start()
    await entry.load()
    #expect(entry.canUseDevelopmentControls == false)
    #expect(await backend.creates.isEmpty)
    #expect(await backend.sends.isEmpty)
    await latch.release()
    try await development.value
    #expect(entry.canUseDevelopmentControls)
  }
}
