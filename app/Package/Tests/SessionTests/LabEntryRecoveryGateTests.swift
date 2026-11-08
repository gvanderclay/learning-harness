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
  @Test func completedStartInAnotherWindowRetiresFirstUseIntroduction() async throws {
    let backend = EntryBackend()
    await backend.configure(labs: [])
    var memory = LabEntryMemory()
    let persistence = LabEntryPersistence(
      read: { _ in memory },
      write: { _, next in memory = next }
    )
    let first = LabEntryModel(transport: backend.transport, persistence: persistence,
                              open: { _ in Issue.record("The first window stays on entry") })
    await first.load()
    try #require(first.isFirstLearning)
    first.openingWords = "Understand replication"
    await backend.configure(.beforeSend)
    await first.start()
    try #require(first.hasPendingStart)
    #expect(first.isFirstLearning, "Preserve the introduction while its own Start is unfinished")
    let intent = try #require(memory.pending)
    let other = LabEntryModel(
      transport: backend.transport,
      persistence: persistence,
      open: { _ in }
    )
    await other.load()
    try #require(other.showingSession)
    try #require(memory.pending == nil)
    let completed = LabCatalog.SavedSession(
      id: try intent.expectedSessionID(), mechanics: .recall, completed: false,
      createdAt: 1, updatedAt: 2, title: intent.text
    )
    await backend.configure(learningSessions: [completed])
    // This window still holds the unfinished Start from its first-use load. The retry
    // discovers the other window's completion and retires the first-use presentation.
    await first.start()
    #expect(first.error == nil)
    #expect(first.hasPendingStart == false)
    #expect(first.isFirstLearning == false)
    #expect(first.openingWords.isEmpty)
    #expect(first.showingSession == false)
    #expect(first.current?.id == completed.id)
    #expect(memory.current == (try intent.expectedSessionID()).value)
    #expect(await backend.learningCreates.count == 1)
    #expect(await backend.sends.count == 1)
    #expect(await backend.actualTurns == 1)
  }

  @Test func completedStartRefreshesResumeInsteadOfOverwritingItWithAnOlderSession() async throws {
    let backend = EntryBackend()
    let older = LabCatalog.SavedSession(
      id: try .forLearningCreation(createID: UUID()), mechanics: .recall, completed: false,
      createdAt: 1, updatedAt: 1000, title: "Older learning"
    )
    await backend.configure(labs: [], learningSessions: [older])
    var memory = LabEntryMemory(current: older.id.value)
    let persistence = LabEntryPersistence(
      read: { _ in memory },
      write: { _, next in memory = next }
    )
    var opened: [SessionID] = []
    let first = LabEntryModel(transport: backend.transport, persistence: persistence,
                              open: { opened.append($0) })
    await first.load()
    #expect(first.current?.id == older.id)
    first.openingWords = "New learning"
    await backend.configure(.beforeSend)
    await first.start()
    let intent = try #require(memory.pending)
    let other = LabEntryModel(
      transport: backend.transport,
      persistence: persistence,
      open: { _ in }
    )
    await other.load()
    try #require(other.showingSession)
    let completed = LabCatalog.SavedSession(
      id: try intent.expectedSessionID(), mechanics: .recall, completed: false,
      createdAt: 2, updatedAt: 2, title: intent.text
    )
    await backend.configure(learningSessions: [older, completed])
    await first.start()
    #expect(first.error == nil)
    #expect(
      first.current?.id == completed.id,
      "Remembered completion wins even over an older record's later timestamp"
    )
    let resume = try #require(first.current)
    await first.resume(resume)
    #expect(opened == [completed.id])
    #expect(memory.current == completed.id.value)
    #expect(await backend.sends.count == 1)
  }

  @Test(.timeLimit(.minutes(1)), arguments: [false, true])
  func ordinaryOwnerFailureOffersExplicitRetryWithoutAutomaticWaiterRetries(
    acceptedBeforeFailure: Bool
  ) async throws {
    let backend = EntryBackend()
    let latch = RecoveryLatch()
    let intent = LabEntryMemory.StartIntent(mechanics: .recall, text: "Preserve my exact goal",
                                            createID: UUID(), commandID: UUID())
    var memory = LabEntryMemory(pending: intent)
    let persistence = LabEntryPersistence(
      read: { _ in memory },
      write: { _, next in memory = next }
    )
    var transport = backend.transport
    transport.accepted = { session, command, action in
      let accepted = try await backend.check(session, command, action)
      if !acceptedBeforeFailure {
        await latch.suspend()
        throw URLError(.networkConnectionLost)
      }
      return accepted
    }
    let owner = LabEntryModel(transport: transport, persistence: persistence, open: { _ in
      await latch.suspend()
      throw URLError(.networkConnectionLost)
    })
    let recovery = Task { await owner.load() }
    await latch.waitUntilEntered()
    let reads = AsyncStream<Void>.makeStream()
    defer { reads.continuation.finish() }
    let waitingPersistence = LabEntryPersistence(read: { _ in
      reads.continuation.yield(())
      return memory
    }, write: { _, next in memory = next })
    var opened: [SessionID] = []
    let waiting = (0..<3).map { _ in
      LabEntryModel(transport: backend.transport, persistence: waitingPersistence,
                    open: { opened.append($0) })
    }
    let tasks = waiting.map { model in Task { await model.load() } }
    var signals = reads.stream.makeAsyncIterator()
    for _ in waiting { _ = await signals.next() }
    #expect(waiting.allSatisfy { $0.waitingForStartRecovery })
    await latch.release()
    await recovery.value
    for task in tasks { await task.value }
    #expect(owner.error != nil)
    #expect(waiting
      .allSatisfy {
        !$0.busy && !$0.waitingForStartRecovery && $0.error != nil && $0.hasPendingStart && $0
          .canStart })
    #expect(waiting.allSatisfy { $0.openingWords == intent.text && !$0.showingSession })
    #expect(opened.isEmpty)
    #expect(memory.pending?.commandID == intent.commandID)
    #expect(
      await backend.checks.count == 1,
      "Wakeup must not retry a failed owner's network operation"
    )
    #expect(await backend.sends.count == (acceptedBeforeFailure ? 1 : 0))
    await waiting[0].start() // A deliberate retry can still recover the original request.
    #expect(waiting[0].showingSession)
    #expect(opened == [try intent.expectedSessionID()])
    #expect(memory.pending == nil)
    #expect(await backend.actualTurns == 1)
    #expect(await backend.sends.count == 1)
    #expect(await backend.learningCreates.count == 1)
  }

  @Test(.timeLimit(.minutes(1)), arguments: [false, true], [false, true])
  func restoredWindowsLeaveOneOwnerOfThePendingStart(
    learning: Bool,
    cancelOwner: Bool
  ) async throws {
    let backend = EntryBackend()
    let latch = RecoveryLatch()
    let intent = LabEntryMemory.StartIntent(
      lab: learning ? nil : "real-catalog-id", mechanics: .recall,
      text: "Original saved opening", createID: UUID(), commandID: UUID()
    )
    var memory = LabEntryMemory(pending: intent)
    let persistence = LabEntryPersistence(
      read: { _ in memory },
      write: { _, next in memory = next }
    )
    var transport = backend.transport
    transport.accepted = { session, command, action in
      await latch.suspend()
      return try await backend.check(session, command, action)
    }
    var ownerOpened: [SessionID] = []
    var otherOpened: [SessionID] = []
    let otherRead = AsyncStream<Void>.makeStream()
    defer { otherRead.continuation.finish() }
    let otherPersistence = LabEntryPersistence(read: { _ in
      otherRead.continuation.yield(())
      return memory
    }, write: { _, next in memory = next })
    let owner = LabEntryModel(transport: transport, persistence: persistence,
                              open: { ownerOpened.append($0) })
    let other = LabEntryModel(transport: backend.transport, persistence: otherPersistence,
                              open: { otherOpened.append($0) })
    let recovery = Task { await owner.load() }
    await latch.waitUntilEntered()
    let waiting = Task { await other.load() }
    for await _ in otherRead.stream { break }
    #expect(other.busy)
    #expect(other.waitingForStartRecovery)
    #expect(other.loadingMessage == "Another window is restoring this start…")
    #expect(other.canStart == false)
    #expect(other.error == nil)
    #expect(other.showingSession == false)
    #expect(other.hasPendingStart)
    #expect(other.canUseDevelopmentControls == false)
    #expect(otherOpened.isEmpty)
    #expect(await backend.sends.isEmpty)
    if cancelOwner { recovery.cancel() }
    await latch.release()
    await recovery.value
    // Waiting must settle by itself: refresh a successful completion, or take over
    // the exact saved intent when the owner cancels, without another button press.
    await waiting.value
    #expect(other.error == nil)
    #expect(other.busy == false)
    #expect(other.waitingForStartRecovery == false)
    #expect(other.loadingMessage == "Restoring your start…")
    #expect(other.hasPendingStart == false)
    #expect(other.showingSession == cancelOwner)
    #expect(owner.showingSession == !cancelOwner)
    #expect(otherOpened.count == (cancelOwner ? 1 : 0))
    #expect(ownerOpened.count == (cancelOwner ? 0 : 1))
    #expect(memory.pending == nil)
    #expect(await backend.actualTurns == 1)
    #expect(await backend.sends.count == 1)
    #expect(await backend.creates.count + backend.learningCreates.count == 1)
    #expect(await backend.sends.first?.0 == CommandID(intent.commandID))
    #expect(await backend.sends.first?.1 == .message(intent.text))
  }

  @Test(.timeLimit(.minutes(1)))
  func cancellingAWaitingWindowDoesNotReleaseTheOwnerOrStrandOtherWaiters() async throws {
    let backend = EntryBackend()
    let latch = RecoveryLatch()
    let intent = LabEntryMemory.StartIntent(mechanics: .recall, text: "Keep this saved goal",
                                            createID: UUID(), commandID: UUID())
    var memory = LabEntryMemory(pending: intent)
    let persistence = LabEntryPersistence(
      read: { _ in memory },
      write: { _, next in memory = next }
    )
    var transport = backend.transport
    transport.accepted = { session, command, action in
      await latch.suspend()
      return try await backend.check(session, command, action)
    }
    let owner = LabEntryModel(transport: transport, persistence: persistence, open: { _ in })
    let recovery = Task { await owner.load() }
    await latch.waitUntilEntered()
    let reads = AsyncStream<Void>.makeStream()
    defer { reads.continuation.finish() }
    let waitingPersistence = LabEntryPersistence(read: { _ in
      reads.continuation.yield(())
      return memory
    }, write: { _, next in memory = next })
    let cancelled = LabEntryModel(transport: backend.transport, persistence: waitingPersistence,
                                  open: { _ in Issue.record("A cancelled waiter must not open") })
    let closing = Task { await cancelled.load() }
    for await _ in reads.stream { break }
    #expect(cancelled.waitingForStartRecovery)
    closing.cancel()
    await closing.value
    #expect(cancelled.busy == false)
    #expect(cancelled.waitingForStartRecovery == false)
    #expect(cancelled.error == nil)
    #expect(cancelled.hasPendingStart)

    var opened: [SessionID] = []
    let waiting = (0..<2).map { _ in
      LabEntryModel(transport: backend.transport, persistence: waitingPersistence,
                    open: { opened.append($0) })
    }
    let tasks = waiting.map { model in Task { await model.load() } }
    var signals = reads.stream.makeAsyncIterator()
    for _ in waiting { _ = await signals.next() }
    #expect(waiting.allSatisfy { $0.busy && $0.waitingForStartRecovery && !$0.canStart })
    #expect(owner.busy)
    #expect(
      await backend.sends.isEmpty,
      "Cancelling a waiter cannot release another window's ownership"
    )
    // All live waiters wake on release, but only one can acquire recovery at a time.
    recovery.cancel()
    await latch.release()
    await recovery.value
    for task in tasks { await task.value }
    #expect(waiting
      .allSatisfy {
        !$0.busy && !$0.waitingForStartRecovery && $0.error == nil && !$0.hasPendingStart })
    #expect(waiting.filter(\.showingSession).count == 1)
    #expect(opened == [try intent.expectedSessionID()])
    #expect(await backend.actualTurns == 1)
    #expect(await backend.sends.count == 1)
    #expect(await backend.learningCreates.count == 1)
    #expect(memory.pending == nil)
  }

  @Test(.timeLimit(.minutes(1)), arguments: [false, true], [0, 1, 2, 3])
  func developmentTransactionsCannotCompeteWithStartupRecovery(
    suspendBeforeOpen: Bool, variant: Int
  ) async throws {
    let backend = EntryBackend()
    let latch = RecoveryLatch()
    let cancelRecovery = variant % 2 == 1
    let learning = variant >= 2
    let lab: String? = learning ? nil : "real-catalog-id"
    let createID = UUID()
    let id = try learning ? SessionID.forLearningCreation(createID: createID) :
      SessionID.forCreation(lab: "real-catalog-id", createID: createID)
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
    #expect(await backend.learningCreates.isEmpty)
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

  @Test(.timeLimit(.minutes(1)), arguments: [false, true])
  func lateCreateOrAcceptedSendAfterCancellationKeepsOriginalNeutralStart(
    sendStage: Bool
  ) async throws {
    let backend = EntryBackend()
    await backend.configure(labs: [])
    let latch = RecoveryLatch()
    var memory = LabEntryMemory()
    let persistence = LabEntryPersistence(read: { _ in memory },
                                          write: { _, next in memory = next })
    var transport = backend.transport
    transport.createLearning = { mechanics, create in
      let id = try await backend.createLearning(mechanics, create)
      if !sendStage { await latch.suspend() }
      return id // Intentionally noncooperative after cancellation.
    }
    transport.submit = { id, command, action in
      let accepted = try await backend.submit(id, command, action)
      if sendStage { await latch.suspend() }
      return accepted
    }
    var opened: [SessionID] = []
    let entry = LabEntryModel(transport: transport, persistence: persistence,
                              open: { opened.append($0) })
    await entry.load()
    entry.openingWords = "Original neutral goal\n  "
    let starting = Task { await entry.start() }
    await latch.waitUntilEntered()
    let original = try #require(memory.pending)
    starting.cancel()
    await latch.release()
    await starting.value
    #expect(opened.isEmpty, "A late result must not publish a cancelled handoff.")
    #expect(entry.showingSession == false)
    #expect(entry.hasPendingStart)
    #expect(entry.canUseDevelopmentControls == false)
    #expect(memory.pending?.createID == original.createID)
    #expect(memory.pending?.commandID == original.commandID)
    #expect(memory.pending?.text == original.text)
    #expect(await backend.sends.count == (sendStage ? 1 : 0))

    let restored = LabEntryModel(transport: backend.transport, persistence: persistence,
                                 open: { opened.append($0) })
    await restored.load()
    #expect(restored.showingSession)
    #expect(memory.pending == nil)
    #expect(opened == [try original.expectedSessionID()])
    #expect(await backend.actualTurns == 1)
    #expect(await backend.sends.count == 1)
    #expect(await backend.sessions.count == 1)
    #expect(await backend.learningCreates.allSatisfy { $0.1 == original.createID })
    #expect(await backend.sends.first?.0 == CommandID(original.commandID))
    #expect(await backend.sends.first?.1 == .message(original.text))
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
