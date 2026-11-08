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
    .init(id: try .forLearningCreation(createID: UUID()), mechanics: .recall, completed: false,
          createdAt: created, updatedAt: updated, title: title, waiting: waiting)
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

  @Test func rowsAreNewestFirstWithoutLegacyProbes() async throws {
    let old = try saved("Old", updated: 10)
    let newest = try saved("Newest", updated: 30)
    let middle = try saved("Middle", updated: 20)
    let tieLater = try saved("Tie, created later", updated: 10, created: 5)
    let probe = LabCatalog.SavedSession(
      id: try .forCreation(lab: "real-catalog-id", createID: UUID()), mechanics: .recall,
      completed: false, createdAt: 1, updatedAt: 99
    )
    await backend.configure(
      labs: [.init(id: "real-catalog-id", name: "A lab", goal: "G", sessions: [probe])],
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
    await model.openSaved(second.id)
    #expect(opened == [first.id], "A second choice while opening is ignored")
    await latch.release()
    await opening.value
    #expect(model.canOpenSaved)
    #expect(model.openSessionID == first.id)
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
  }

  @Test func refreshUpdatesStatusWithoutLeavingTheSession() async throws {
    let first = try saved("First", updated: 2)
    await backend.configure(learningSessions: [first])
    let model = entry()
    await model.load()
    await model.openSaved(first.id)
    #expect(model.savedRows.first?.status == nil)
    let answered = LabCatalog.SavedSession(
      id: first.id, mechanics: .recall, completed: false, createdAt: 1, updatedAt: 3,
      title: "First", waiting: .answer
    )
    await backend.configure(learningSessions: [answered])
    await model.refreshSaved()
    #expect(model.savedRows.first?.status == "Waiting for your answer")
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
        LabCatalog.SavedSession(id: $0, mechanics: .recall, completed: false, createdAt: 5,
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
    #expect(model.savedRows.map(\.title) == ["Learn caching"])
    #expect(model.openSessionID == model.savedRows.first?.id)
  }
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
