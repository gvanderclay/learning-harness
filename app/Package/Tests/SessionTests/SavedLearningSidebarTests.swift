import Connection
import Foundation
import Testing

@testable import Session

private actor OpenLatch {
  private var enteredWaiter: CheckedContinuation<Void, Never>?
  private var releaseWaiter: CheckedContinuation<Void, Never>?
  private var entered = false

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

/// The saved-learning sidebar's model: newest first, this window's open session selected,
/// rows disabled while a session opens, and refetched when the saved status can change.
@MainActor
struct SavedLearningSidebarTests {
  private let backend = EntryBackend()

  private func saved(_ title: String, updated: Double, created: Double = 1,
                     waiting: LabCatalog.SavedSession.Waiting? = nil) throws -> LabCatalog
    .SavedSession
  {
    .init(
      id: try .forLearningCreation(createID: UUID()),
      mechanics: .recall,
      createdAt: created,
      updatedAt: updated,
      title: title,
      waiting: waiting
    )
  }

  private func entry(
    transport: LabEntryTransport? = nil,
    open: @escaping @MainActor (SessionID) async throws -> Void = { _ in }
  ) -> LabEntryModel {
    var memory = LabEntryMemory()
    return LabEntryModel(
      transport: transport ?? backend.transport,
      persistence: .init(read: { _ in memory }, write: { memory = $1 }),
      open: open
    )
  }

  @Test func rowsAreNewestFirst() async throws {
    let old = try saved("Old", updated: 10)
    let newest = try saved("Newest", updated: 30)
    let middle = try saved("Middle", updated: 20)
    let tieLater = try saved("Tie, created later", updated: 10, created: 5)
    await backend.configure(
      labs: [.init(id: "real-catalog-id", name: "A lab", goal: "G")],
      learningSessions: [old, newest, tieLater, middle]
    )
    let model = entry()
    await model.load()
    #expect(model.savedRows.map(\.title) == ["Newest", "Middle", "Tie, created later", "Old"])
  }

  @Test func selectionIsThisWindowsOpenSession() async throws {
    let first = try saved("First", updated: 2)
    let second = try saved("Second", updated: 1)
    await backend.configure(learningSessions: [first, second])
    var opened: [SessionID] = []
    let model = entry { opened.append($0) }
    await model.load()
    #expect(model.openSessionID == nil, "The start screen has no selected row")
    await model.openSaved(second.id)
    #expect(model.showingSession)
    #expect(model.openSessionID == second.id)
    await model.openSaved(first.id)
    #expect(model.openSessionID == first.id)
    #expect(opened == [second.id, first.id])
    await model.openSaved(first.id)
    #expect(opened == [second.id, first.id], "Choosing the open row does not reopen it")
    await model.showEntry()
    #expect(model.openSessionID == nil)
  }

  @Test func rowsAreDisabledWhileASessionIsOpening() async throws {
    let first = try saved("First", updated: 2)
    let second = try saved("Second", updated: 1)
    await backend.configure(learningSessions: [first, second])
    let latch = OpenLatch()
    var opened: [SessionID] = []
    let model = entry { id in
      opened.append(id)
      await latch.suspend()
    }
    await model.load()
    #expect(model.canOpenSaved)
    let opening = Task { await model.openSaved(first.id) }
    await latch.waitUntilEntered()
    #expect(model.canOpenSaved == false)
    #expect(model.openSessionID == first.id, "Selection commits before open completes")
    await model.openSaved(second.id)
    #expect(opened == [first.id], "A second choice while opening is ignored")
    await latch.release()
    await opening.value
    #expect(model.canOpenSaved)
    #expect(model.openSessionID == first.id)
  }

  @Test func backKeepsRowsWhileRefreshing() async throws {
    let first = try saved("First", updated: 2)
    let second = try saved("Second", updated: 1)
    await backend.configure(learningSessions: [first, second])
    let backend = backend
    let latch = OpenLatch()
    let hook = CatalogHook()
    var transport = backend.transport
    transport.catalog = { @MainActor in
      hook.requests += 1
      if hook.requests > 1 { await latch.suspend() }
      return try await backend.catalog()
    }
    let model = entry(transport: transport)
    await model.load()
    await model.openSaved(first.id)
    let back = Task { await model.showEntry() }
    await latch.waitUntilEntered()
    #expect(model.showingSession == false)
    #expect(model.openSessionID == nil)
    #expect(model.savedRows.map(\.id) == [first.id, second.id])
    await latch.release()
    await back.value
    #expect(model.savedRows.map(\.id) == [first.id, second.id])
  }

  @Test func backStillRestoresANewlyPersistedDurableStart() async throws {
    let first = try saved("First", updated: 2)
    await backend.configure(learningSessions: [first])
    var memory = LabEntryMemory()
    let model = LabEntryModel(transport: backend.transport,
                              persistence: .init(read: { _ in memory }, write: { memory = $1 }),
                              open: { _ in })
    await model.load()
    await model.openSaved(first.id)
    let pending = LabEntryMemory.StartIntent(
      mechanics: .recall, text: "An unfinished goal", createID: UUID(), commandID: UUID()
    )
    memory.pending = pending
    await model.showEntry()
    #expect(!model.hasPendingStart)
    #expect(model.openSessionID == (try pending.expectedSessionID()))
    #expect(model.showingSession)
    #expect(await backend.learningCreates.count == 1)
  }

  @Test func switchingFromACommitsBBeforeItsWatchOpens() async throws {
    let first = try saved("First", updated: 2)
    let second = try saved("Second", updated: 1)
    await backend.configure(learningSessions: [first, second])
    let latch = OpenLatch()
    let model = entry { id in if id == second.id { await latch.suspend() } }
    await model.load()
    await model.openSaved(first.id)
    let switching = Task { await model.openSaved(second.id) }
    await latch.waitUntilEntered()
    #expect(model.openSessionID == second.id)
    #expect(model.busy)
    await latch.release()
    await switching.value
    #expect(model.openSessionID == second.id)
  }

  @Test func cancellingASwitchClearsTheUnloadedDestination() async throws {
    let first = try saved("First", updated: 2)
    let second = try saved("Second", updated: 1)
    await backend.configure(learningSessions: [first, second])
    let latch = OpenLatch()
    let model = entry { id in if id == second.id { await latch.suspend() } }
    await model.load()
    await model.openSaved(first.id)
    let switching = Task { await model.openSaved(second.id) }
    await latch.waitUntilEntered()
    #expect(model.openSessionID == second.id)
    switching.cancel()
    await latch.release()
    await switching.value
    #expect(model.openSessionID == nil)
    #expect(!model.showingSession)
    #expect(!model.busy)
    #expect(model.error == nil, "Cancellation is not a backend failure")
  }

  @Test func onlyCatalogLoadFailureOffersInlineReload() async throws {
    let model = entry()
    await backend.configure(.catalog)
    await model.load()
    #expect(model.savedLearningLoadFailed)
    await backend.configure()
    await model.load()
    #expect(!model.savedLearningLoadFailed)
    await backend.configure(.catalog)
    await model.refreshSaved()
    #expect(!model.savedLearningLoadFailed, "Background failure keeps the saved rows")
  }

  @Test func aFailedSwitchReturnsToTheStartScreenWithItsError() async throws {
    let first = try saved("First", updated: 2)
    let second = try saved("Second", updated: 1)
    await backend.configure(learningSessions: [first, second])
    let model = entry { id in
      if id == second.id { throw ConnectionFailure.missing }
    }
    await model.load()
    await model.openSaved(first.id)
    try #require(model.openSessionID == first.id)
    await model.openSaved(second.id)
    #expect(model.showingSession == false, "The error is shown, not a half-open session")
    #expect(model.openSessionID == nil)
    #expect(model.error?.contains("Could not open the saved session") == true)
    #expect(!model.savedLearningLoadFailed)
  }

  @Test func refreshUpdatesStatusWithoutLeavingTheSession() async throws {
    let first = try saved("First", updated: 2)
    await backend.configure(learningSessions: [first])
    let model = entry()
    await model.load()
    await model.openSaved(first.id)
    #expect(model.savedRows.first?.status == nil)
    let answered = LabCatalog.SavedSession(
      id: first.id, mechanics: .recall, createdAt: 1, updatedAt: 3,
      title: "First", waiting: .answer
    )
    await backend.configure(learningSessions: [answered])
    await model.refreshSaved()
    #expect(model.savedRows.first?.status == "Your answer")
    #expect(model.showingSession)
    #expect(model.openSessionID == first.id)
  }

  @Test func aFailedRefreshKeepsTheRows() async throws {
    let first = try saved("First", updated: 2)
    await backend.configure(learningSessions: [first])
    let model = entry()
    await model.load()
    await backend.configure(.catalog)
    await model.refreshSaved()
    #expect(model.savedRows.map(\.id) == [first.id])
    #expect(model.error == nil, "A background refetch does not replace the page with an error")
  }

  @Test func newLearningAppearsInTheListOnceCreated() async throws {
    await backend.configure(labs: [])
    let backend = backend
    var transport = backend.transport
    transport.catalog = {
      var catalog = try await backend.catalog()
      let created = await backend.sessions.values.map {
        LabCatalog.SavedSession(id: $0, mechanics: .recall, createdAt: 5,
                                updatedAt: 5, title: "Learn caching")
      }
      catalog = .init(storeID: catalog.storeID, mechanics: catalog.mechanics, labs: catalog.labs,
                      learningSessions: catalog.learningSessions + created)
      return catalog
    }
    let model = entry(transport: transport)
    await model.load()
    #expect(model.savedRows.isEmpty)
    model.openingWords = "Learn caching"
    await model.start()
    #expect(model.showingSession)
    await model.drainingRefresh?.value
    #expect(model.savedRows.map(\.title) == ["Learn caching"])
    #expect(model.openSessionID == model.savedRows.first?.id)
  }

  /// Showing the lesson removes entry, whose disappearance cancels the action that owns Start.
  @Test func newLearningIsListedEvenWhenLeavingEntryCancelsStart() async throws {
    await backend.configure(labs: [])
    let backend = backend
    let hook = CatalogHook()
    var transport = backend.transport
    transport.catalog = { @MainActor in
      hook.requests += 1
      hook.onRequest?()
      try Task.checkCancellation()
      let catalog = try await backend.catalog()
      let created = await backend.sessions.values.map {
        LabCatalog.SavedSession(id: $0, mechanics: .recall, createdAt: 5,
                                updatedAt: 5, title: "Learn caching")
      }
      return .init(storeID: catalog.storeID, mechanics: catalog.mechanics, labs: catalog.labs,
                   learningSessions: catalog.learningSessions + created)
    }
    let model = entry(transport: transport)
    await model.load()
    model.openingWords = "Learn caching"
    var start: Task<Void, Never>?
    // As LabEntryView.onDisappear: once the session shows, entry's action task is cancelled.
    hook.onRequest = { if model.showingSession { start?.cancel() } }
    start = Task { await model.start() }
    await start?.value
    #expect(model.showingSession)
    // The model, not entry's cancelled action, owns the post-Start refresh.
    await model.drainingRefresh?.value
    #expect(model.savedRows.map(\.title) == ["Learn caching"])
  }

  private func createdCatalog(_ backend: EntryBackend) async throws -> LabCatalog {
    let catalog = try await backend.catalog()
    let created = await backend.sessions.values.map {
      LabCatalog.SavedSession(id: $0, mechanics: .recall, createdAt: 5,
                              updatedAt: 5, title: "Learn caching")
    }
    return .init(storeID: catalog.storeID, mechanics: catalog.mechanics, labs: catalog.labs,
                 learningSessions: catalog.learningSessions + created)
  }

  @Test func aStartedSessionShowsWhileTheListIsStillLoading() async throws {
    await backend.configure(labs: [])
    let backend = backend
    let hook = CatalogHook()
    var transport = backend.transport
    transport.catalog = { @MainActor in
      hook.requests += 1
      let request = hook.requests
      if request == 1 { return try await backend.catalog() }
      return try await withCheckedThrowingContinuation { hook.waiters[request] = $0 }
    }
    let model = entry(transport: transport)
    await model.load()
    model.openingWords = "Learn caching"
    let start = Task { await model.start() }
    for _ in 0..<200 where !model.showingSession {
      try await Task.sleep(for: .milliseconds(5))
    }
    #expect(model.showingSession, "The opened session is not held behind the list request")
    #expect(model.savedRows.isEmpty)
    for _ in 0..<200 where hook.waiters[2] == nil {
      try await Task.sleep(for: .milliseconds(5))
    }
    let created = try await createdCatalog(backend)
    hook.waiters[2]?.resume(returning: created)
    await start.value
    await model.drainingRefresh?.value
    #expect(model.showingSession)
    #expect(model.busy == false)
    #expect(model.savedRows.map(\.title) == ["Learn caching"])
  }

  @Test func aFailingListDoesNotHoldOrUndoAStartedSession() async throws {
    await backend.configure(labs: [])
    let backend = backend
    let hook = CatalogHook()
    var transport = backend.transport
    transport.catalog = { @MainActor in
      hook.requests += 1
      if hook.requests == 1 { return try await backend.catalog() }
      throw ConnectionFailure.unavailable("List unavailable.")
    }
    let model = entry(transport: transport)
    await model.load()
    model.openingWords = "Learn caching"
    await model.start()
    await model.drainingRefresh?.value
    #expect(model.showingSession)
    #expect(model.hasPendingStart == false)
    #expect(model.error == nil)
    #expect(model.savedRows.isEmpty)
    #expect(hook.requests == 2)
  }

  @Test func anOlderCatalogResponseCannotReplaceANewerOne() async throws {
    let first = try saved("First", updated: 2)
    let answered = LabCatalog.SavedSession(
      id: first.id, mechanics: .recall, createdAt: 1, updatedAt: 3,
      title: "First", waiting: .answer
    )
    let scope = String(repeating: "a", count: 64)
    func catalog(_ saved: LabCatalog.SavedSession) -> LabCatalog {
      .init(storeID: scope, mechanics: .recall, labs: [], learningSessions: [saved])
    }
    let hook = CatalogHook()
    var transport = backend.transport
    transport.catalog = { @MainActor in
      hook.requests += 1
      let request = hook.requests
      if request == 1 { return catalog(first) }
      return try await withCheckedThrowingContinuation { hook.waiters[request] = $0 }
    }
    let model = entry(transport: transport)
    await model.load()
    let older = Task { await model.refreshSaved() }
    while hook.waiters[2] == nil { await Task.yield() }
    let newer = Task { await model.refreshSaved() }
    while hook.waiters[3] == nil { await Task.yield() }
    hook.waiters[3]?.resume(returning: catalog(answered))
    await newer.value
    #expect(model.savedRows.first?.status == "Your answer")
    hook.waiters[2]?.resume(returning: catalog(first))
    await older.value
    #expect(model.savedRows.first?.status == "Your answer",
            "The stale response finished last but must not win")
  }

  @Test func aStatusChangeWhileOpeningIsFetchedOnceOpeningEnds() async throws {
    let first = try saved("First", updated: 2)
    await backend.configure(learningSessions: [first])
    let latch = OpenLatch()
    let model = entry { _ in await latch.suspend() }
    await model.load()
    let opening = Task { await model.openSaved(first.id) }
    await latch.waitUntilEntered()
    let answered = LabCatalog.SavedSession(
      id: first.id, mechanics: .recall, createdAt: 1, updatedAt: 3,
      title: "First", waiting: .answer
    )
    await backend.configure(learningSessions: [answered])
    // The window's trigger for a question appearing; no later event follows.
    await model.refreshSaved()
    await latch.release()
    await opening.value
    for _ in 0..<200 where model.savedRows.first?.status == nil {
      try await Task.sleep(for: .milliseconds(5))
    }
    #expect(model.savedRows.first?.status == "Your answer")
  }
}

@MainActor
private final class CatalogHook {
  var requests = 0
  var onRequest: (() -> Void)?
  var waiters: [Int: CheckedContinuation<LabCatalog, any Error>] = [:]
}

/// The session model publishes a change when its saved status may differ: a turn ended or a
/// question appeared. Opening or reconnecting alone does not.
@MainActor
struct SavedStatusChangeTests {
  private let id = SessionID("learning_" + String(repeating: "b", count: 32))

  private func opened() async throws -> SessionModel {
    let transport = SessionTransport(
      watch: { session in
        AsyncThrowingStream { sink in
          sink.yield(.restored(.init(
            id: session, revision: 0, history: [], phase: .probe, continuation: nil
          )))
          sink.yield(.ended(revision: 0, continuation: nil))
        }
      },
      submit: { _, _, _ in throw ConnectionFailure.invalidResponse },
      abort: { _ in }
    )
    let model = SessionModel(transport: transport)
    try await model.open(id)
    return model
  }

  @Test func openingDoesNotAskForARefetch() async throws {
    let model = try await opened()
    #expect(model.savedStatusChanges == 0)
  }

  @Test func aTurnEndingAsksForARefetch() async throws {
    let model = try await opened()
    model.apply(.started(TurnID("turn-1")))
    #expect(model.savedStatusChanges == 0)
    model.apply(.ended(revision: 1, continuation: nil))
    #expect(model.savedStatusChanges == 1)
    model.apply(.ended(revision: 1, continuation: nil))
    #expect(model.savedStatusChanges == 1, "An idle end is not a turn ending")
  }

  @Test func aQuestionAppearingAsksForARefetch() async throws {
    let model = try await opened()
    model.apply(.started(TurnID("turn-1")))
    model.apply(.question(.recall(id: QuestionID("q1"), text: "Why?", details: nil)))
    #expect(model.hasOpenQuestion)
    #expect(model.savedStatusChanges == 1)
    model.apply(.question(.recall(id: QuestionID("q1"), text: "Why?", details: nil)))
    #expect(model.savedStatusChanges == 1, "The same open question is not a new one")
  }
}
