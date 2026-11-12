import Connection
import Foundation
import Observation
import Testing
@testable import Session

@MainActor
struct DurableStartTests {
  @Test func practiceStartPersistsItsSourceAndReusesTheExactIntentAfterALostReceipt() async throws {
    let fixture = DurableFixture()
    let source = SessionID("learning_" + String(repeating: "b", count: 32))
    var transport = fixture.transport
    transport.createPractice = { @MainActor mechanics, create, parent in
      #expect(parent == source)
      #expect(fixture.memory.pending?.practiceFrom == source.value)
      fixture.creates.append((mechanics, create))
      return try .forLearningCreation(createID: create)
    }
    let core = DurableStart(transport: transport, persistence: fixture.persistence,
                            ownership: fixture.ownership)
    try core.load(scope: fixture.scope)
    try core.persistIntent(scope: fixture.scope, mechanics: .choice, text: "Start practice",
                           practiceFrom: source)
    let saved = try JSONDecoder().decode(
      LabEntryMemory.self,
      from: JSONEncoder().encode(fixture.memory)
    )
    #expect(saved.pending?.practiceFrom == source.value)
    fixture.failStage = "submit"
    #expect(await fixture.run(core) == .failed)
    #expect(core.memory?.pending?.practiceFrom == source.value)
    fixture.failStage = nil
    #expect(await fixture.run(core) == .opened)
    #expect(fixture.creates.count == 1)
    #expect(fixture.sends.count == 1)
    #expect(fixture.checks.count == 2)
    #expect(core.memory?.pending == nil)
  }

  @Test func exactRequestAndOpenCheckClearPublishOrderWithoutEntry() async throws {
    let fixture = DurableFixture()
    let core = fixture.core()
    try core.load(scope: fixture.scope)
    try core.persistIntent(scope: fixture.scope, mechanics: .choice, text: "  Exact goal\n")
    let intent = try #require(fixture.memory.pending)
    let id = try intent.expectedSessionID()
    fixture.onOpen = {
      #expect(core.memory?.pending?.session == id.value)
      #expect(fixture.memory.pending?.commandID == intent.commandID)
      #expect(fixture.memory.current == nil)
    }
    #expect(await fixture.run(core) == .opened)
    #expect(fixture.events == [
      "write-intent", "create", "write-session", "check", "submit", "open", "write-clear",
      "publish",
    ])
    #expect(fixture.creates.count == 1)
    #expect(fixture.creates.first?.0 == .choice)
    #expect(fixture.creates.first?.1 == intent.createID)
    #expect(fixture.checks.map(\.0) == [CommandID(intent.commandID)])
    #expect(fixture.checks.map(\.1) == [.message(intent.text)])
    #expect(fixture.sends.map(\.0) == [CommandID(intent.commandID)])
    #expect(fixture.sends.map(\.1) == [.message(intent.text)])
    #expect(core.memory?.current == id.value)
    #expect(core.memory?.pending == nil)
  }

  @Test(arguments: ["check", "submit", "open"])
  func unknownAcceptanceLostReceiptAndFailedOpenRetainOriginalRequest(stage: String) async throws {
    let fixture = DurableFixture()
    let core = fixture.core()
    try core.load(scope: fixture.scope)
    try core.persistIntent(scope: fixture.scope, mechanics: .recall, text: "Original")
    let intent = try #require(fixture.memory.pending)
    fixture.failStage = stage
    #expect(await fixture.run(core) == .failed)
    #expect(core.memory?.pending?.createID == intent.createID)
    #expect(core.memory?.pending?.commandID == intent.commandID)
    #expect(core.memory?.pending?.text == intent.text)
    #expect(core.memory?.current == nil)
    #expect(fixture.events.contains("publish") == false)
    // A changed draft/mechanic cannot replace the persisted request.
    try core.persistIntent(scope: fixture.scope, mechanics: .choice, text: "Replacement")
    fixture.failStage = nil
    #expect(await fixture.run(core) == .opened)
    #expect(fixture.creates.count == 1)
    #expect(fixture.sends.count == 1, "Accepted/lost receipts and failed open never POST again.")
    #expect(fixture.sends.first?.1 == .message(intent.text))
    #expect(fixture.checks.count == 2)
  }

  @Test func unknownWriteAndStaleWindowShareTheGuardUsedByResumeAndDevelopment() throws {
    let fixture = DurableFixture()
    let first = fixture.core()
    let stale = fixture.core()
    try first.load(scope: fixture.scope)
    try stale.load(scope: fixture.scope)
    fixture.failAfterReplacement = true
    #expect(throws: URLError.self) {
      try first.persistIntent(scope: fixture.scope, mechanics: .choice, text: "Kept on disk")
    }
    #expect(first.entryStateKnown == false)
    #expect(first.memory?.pending == nil)
    let intent = try #require(fixture.memory.pending)
    fixture.failAfterReplacement = false
    #expect(throws: ConnectionFailure.self) {
      try stale.saveCurrent(SessionID("another-session"), scope: fixture.scope)
    }
    #expect(stale.entryStateKnown == false)
    #expect(stale.memory?.pending == nil)
    #expect(fixture.memory.pending?.createID == intent.createID)
    #expect(throws: ConnectionFailure.self) {
      try stale.recheckForDevelopment(scope: fixture.scope)
    }
    #expect(stale.memory?.pending?.commandID == intent.commandID)
    #expect(stale.entryStateKnown == false)
    try first.load(scope: fixture.scope)
    #expect(first.entryStateKnown)
    #expect(first.memory?.pending?.createID == intent.createID)
    #expect(fixture.creates.isEmpty)
    #expect(fixture.sends.isEmpty)
  }

  @Test func guardComparesOnlyPendingCreateIDAndDevelopmentDoesNotRefreshEmptyState() throws {
    let fixture = DurableFixture()
    let core = fixture.core()
    try core.load(scope: fixture.scope)
    fixture.memory.current = "another-window-current"
    try core.recheckForDevelopment(scope: fixture.scope)
    #expect(core.memory?.current == nil, "The original development recheck is not a reload.")
    try core.persistIntent(scope: fixture.scope, mechanics: .choice, text: "Original")
    let intent = try #require(fixture.memory.pending)
    fixture.memory.pending = .init(
      mechanics: .recall, text: "Same create identity, different fields",
      createID: intent.createID, commandID: UUID()
    )
    // Preserve the original strictness: this is a create-ID compare, not a broader CAS.
    try core.saveCurrent(SessionID("remembered"), scope: fixture.scope)
    #expect(fixture.memory.pending?.commandID == intent.commandID)
    #expect(fixture.memory.current == "remembered")
    #expect(core.entryStateKnown)
  }

  enum OwnerExit: CaseIterable { case success, failure, bareCancellationError, cancelled }

  @Test(.timeLimit(.minutes(1)), arguments: OwnerExit.allCases)
  func ownerReleaseWakesAllWaitersButOnlyTaskCancellationHandsRecoveryOn(
    exit: OwnerExit
  ) async throws {
    let fixture = DurableFixture(pending: true)
    let owner = fixture.core()
    let cancelledWaiter = fixture.core()
    let waiters = [fixture.core(), fixture.core()]
    for core in [owner, cancelledWaiter] + waiters { try core.load(scope: fixture.scope) }
    let pause = DurablePause()
    fixture.onCheck = {
      if fixture.checks.count == 1 {
        await pause.suspend()
        switch exit {
        case .failure: throw URLError(.networkConnectionLost)
        case .bareCancellationError: throw CancellationError()
        case .cancelled, .success: break
        }
      }
    }
    let ownerTask = Task { await fixture.run(owner) }
    await pause.waitUntilEntered()
    let cancelledSignal = observeWait(cancelledWaiter)
    let cancelledTask = Task { await fixture.run(cancelledWaiter) }
    await cancelledSignal.wait()
    #expect(cancelledWaiter.waitingForOwnership)
    cancelledTask.cancel()
    #expect(await cancelledTask.value == .failed)
    #expect(cancelledWaiter.waitingForOwnership == false)
    #expect(ownerTask.isCancelled == false)
    #expect(fixture.sends.isEmpty, "Cancelling a waiter must not release the owner.")
    let signals = waiters.map(observeWait)
    let tasks = waiters.map { core in Task { await fixture.run(core) } }
    for signal in signals { await signal.wait() }
    #expect(waiters.allSatisfy { $0.waitingForOwnership })
    #expect(fixture.checks.count == 1)
    if exit == .cancelled { ownerTask.cancel() }
    pause.release()
    let ownerResult = await ownerTask.value
    var results: [DurableFixture.Result] = []
    for task in tasks { results.append(await task.value) }
    #expect(owner.waitingForOwnership == false)
    #expect(waiters.allSatisfy { $0.waitingForOwnership == false })
    #expect(ownerTask.isCancelled == (exit == .cancelled))
    switch exit {
    case .success:
      #expect(ownerResult == .opened)
      #expect(results == [.completedElsewhere, .completedElsewhere])
      #expect(fixture.checks.count == 1)
    case .cancelled:
      #expect(ownerResult == .failed)
      #expect(results.filter { $0 == .opened }.count == 1)
      #expect(results.filter { $0 == .completedElsewhere }.count == 1)
      #expect(fixture.checks.count == 2)
    case .failure, .bareCancellationError:
      #expect(ownerResult == .failed)
      #expect(results == [.failed, .failed])
      #expect(fixture.checks.count == 1, "Ordinary failure must not cascade network retries.")
      #expect(fixture.memory.pending != nil)
      #expect(fixture.sends.isEmpty)
      fixture.onCheck = {}
      #expect(await fixture.run(waiters[0]) == .opened, "Explicit retry still works.")
    }
    #expect(fixture.sends.count == 1)
    #expect(fixture.creates.count == 1)
    #expect(fixture.memory.pending == nil)
  }

  @Test(.timeLimit(.minutes(1)))
  func completedElsewhereRefetchRetainsOwnershipAndLocalPendingUntilSameStoreReply() async throws {
    let fixture = DurableFixture(pending: true)
    let first = fixture.core()
    let waiting = fixture.core()
    try first.load(scope: fixture.scope)
    try waiting.load(scope: fixture.scope)
    let intent = try #require(fixture.memory.pending)
    fixture.memory = .init(current: try intent.expectedSessionID().value)
    let pause = DurablePause()
    fixture.onCatalog = {
      if fixture.catalogRequests == 1 { await pause.suspend() }
    }
    let refetch = Task { await fixture.run(first) }
    await pause.waitUntilEntered()
    #expect(first.memory?.pending?.createID == intent.createID)
    let signal = observeWait(waiting)
    let other = Task { await fixture.run(waiting) }
    await signal.wait()
    #expect(waiting.waitingForOwnership, "Refetch is still inside the ownership lifetime.")
    #expect(fixture.catalogRequests == 1)
    pause.release()
    #expect(await refetch.value == .completedElsewhere)
    #expect(await other.value == .completedElsewhere)
    #expect(first.memory?.pending == nil)
    #expect(waiting.memory?.current == fixture.memory.current)
    #expect(fixture.catalogRequests == 2)
    #expect(fixture.creates.isEmpty)
    #expect(fixture.checks.isEmpty)
    #expect(fixture.sends.isEmpty)
    #expect(fixture.events.filter { $0 == "open" }.isEmpty)
  }

  @Test(.timeLimit(.minutes(1)))
  func independentFakeFixtureGroupsHaveIsolatedOwnershipPools() async throws {
    let first = DurableFixture(pending: true)
    let second = DurableFixture()
    // Same synthetic identity, but independent stores/transports, NOT two production files.
    second.memory = first.memory
    let firstCore = first.core()
    let secondCore = second.core()
    try firstCore.load(scope: first.scope)
    try secondCore.load(scope: second.scope)
    let pause = DurablePause()
    first.onCheck = { await pause.suspend() }
    let task = Task { await first.run(firstCore) }
    await pause.waitUntilEntered()
    let progress = AsyncStream<Void>.makeStream()
    second.onCheck = { progress.continuation.yield(()) }
    withObservationTracking { _ = secondCore.waitingForOwnership } onChange: {
      progress.continuation.yield(())
    }
    let secondTask = Task { await second.run(secondCore) }
    // Either independent progress or an erroneous shared-pool wait wakes the assertion.
    for await _ in progress.stream { break }
    progress.continuation.finish()
    #expect(secondCore.waitingForOwnership == false)
    #expect(first.memory.pending != nil)
    #expect(first.sends.isEmpty)
    pause.release()
    #expect(await task.value == .opened)
    #expect(await secondTask.value == .opened)
    #expect(first.sends.count == 1)
    #expect(second.sends.count == 1)
  }

  @Test func entryForwardingObservesNestedDurablePendingChanges() async {
    let fixture = DurableFixture()
    fixture.failStage = "check"
    let entry = LabEntryModel(
      transport: fixture.transport, persistence: fixture.persistence, open: { _ in }
    )
    await entry.load()
    let changes = AsyncStream<Void>.makeStream()
    withObservationTracking { _ = entry.hasPendingStart } onChange: {
      changes.continuation.yield(())
    }
    entry.openingWords = "Observe this goal"
    await entry.start()
    changes.continuation.finish()
    var count = 0
    for await _ in changes.stream { count += 1 }
    #expect(count == 1)
    #expect(entry.hasPendingStart)
  }

  private func observeWait(_ core: DurableStart) -> DurableWaitSignal {
    let signal = DurableWaitSignal()
    withObservationTracking { _ = core.waitingForOwnership } onChange: {
      signal.sink.yield(())
    }
    return signal
  }
}

private struct DurableWaitSignal: Sendable {
  let stream: AsyncStream<Void>
  let sink: AsyncStream<Void>.Continuation
  init() { (stream, sink) = AsyncStream.makeStream() }
  func wait() async {
    for await _ in stream { break }
    sink.finish()
  }
}

@MainActor
private final class DurablePause {
  private let entered = AsyncStream<Void>.makeStream()
  private var continuation: CheckedContinuation<Void, Never>?
  func suspend() async {
    await withCheckedContinuation {
      continuation = $0
      entered.continuation.yield(())
    }
  }
  func waitUntilEntered() async {
    for await _ in entered.stream { break }
    entered.continuation.finish()
  }
  func release() {
    continuation?.resume()
    continuation = nil
  }
}

@MainActor
private final class DurableFixture {
  enum Result { case none, opened, completedElsewhere, failed }
  let scope = String(repeating: "a", count: 64)
  let ownership = StartOwnership()
  var memory = LabEntryMemory()
  var events: [String] = []
  var creates: [(LabCatalog.Mechanics, UUID)] = []
  var checks: [(CommandID, SessionAction)] = []
  var sends: [(CommandID, SessionAction)] = []
  var accepted = false
  var failStage: String?
  var failAfterReplacement = false
  var catalogRequests = 0
  var onCheck: () async throws -> Void = {}
  var onOpen: () -> Void = {}
  var onCatalog: () async -> Void = {}

  init(pending: Bool = false) {
    if pending {
      memory.pending = .init(mechanics: .recall, text: "Saved exact goal",
                             createID: UUID(), commandID: UUID())
    }
  }

  var persistence: LabEntryPersistence {
    .init(read: { _ in self.memory }, write: { _, next in
      self.events.append(next.pending == nil ? "write-clear" :
        (next.pending?.session == nil ? "write-intent" : "write-session"))
      self.memory = next
      if self.failAfterReplacement { throw URLError(.cannotWriteToFile) }
    })
  }

  var transport: LabEntryTransport {
    .init(
      catalog: { @MainActor in
        self.events.append("catalog")
        self.catalogRequests += 1
        await self.onCatalog()
        return .init(storeID: self.scope, mechanics: .choice, labs: [])
      },
      createLearning: { @MainActor mechanics, create in
        self.events.append("create")
        self.creates.append((mechanics, create))
        #expect(self.memory.pending?.createID == create)
        #expect(self.memory.pending?.mechanics == mechanics)
        return try .forLearningCreation(createID: create)
      },
      accepted: { @MainActor _, command, action in
        self.events.append("check")
        self.checks.append((command, action))
        try await self.onCheck()
        if self.failStage == "check" { throw URLError(.networkConnectionLost) }
        return self.accepted
      },
      submit: { @MainActor _, command, action in
        self.events.append("submit")
        self.sends.append((command, action))
        self.accepted = true
        if self.failStage == "submit" { throw URLError(.networkConnectionLost) }
        return .init(command: command, revision: 1)
      }
    )
  }

  func core() -> DurableStart {
    .init(transport: transport, persistence: persistence, ownership: ownership)
  }

  func run(_ core: DurableStart) async -> Result {
    var result = Result.none
    do {
      try await core.finish(scope: scope, open: { _ in
        #expect(core.waitingForOwnership == false, "Acquisition feedback ends before open.")
        self.events.append("open")
        self.onOpen()
        if self.failStage == "open" { throw URLError(.networkConnectionLost) }
      }, publish: {
        #expect(core.memory?.pending == nil)
        #expect(self.memory.pending == nil)
        self.events.append("publish")
        switch $0 {
        case .opened: result = .opened
        case .completedElsewhere: result = .completedElsewhere
        }
      })
      return result
    } catch {
      return .failed
    }
  }
}
