import Connection
import Foundation
import Testing
@testable import Session

@MainActor
private final class EntryMemoryFixture {
  var records: [String: LabEntryMemory] = [:]
  var writes: [LabEntryMemory] = []
  var failWrite = false
  var failRead = false
  var failOpen = true
  var failClearAfterOpen = false
  var failAfterReplacement = false
  var persistence: LabEntryPersistence {
    .init(read: {
      if self.failRead { throw URLError(.cannotOpenFile) }
      return self.records[$0] ?? .init()
    }, write: {
      if self.failWrite { throw URLError(.cannotWriteToFile) }
      self.records[$0] = $1
      self.writes.append($1)
      if self.failAfterReplacement { throw URLError(.cannotWriteToFile) }
    })
  }
}

actor EntryBackend {
  enum Fault: Sendable { case none, createReceipt, beforeSend, sendReceipt, catalog }
  var fault: Fault = .none
  var scope = String(repeating: "a", count: 64)
  var labs: [LabCatalog.Lab] = [
    .init(id: "real-catalog-id", name: "A lab", goal: "Its real Goal.")
  ]
  var learningSessions: [LabCatalog.SavedSession] = []
  var learningCreates: [(LabCatalog.Mechanics, UUID)] = []
  var checks: [(CommandID, SessionAction)] = []
  var sends: [(CommandID, SessionAction)] = []
  var accepted: Set<CommandID> = []
  var sessions: [UUID: SessionID] = [:]
  var actualTurns = 0
  var mechanics = LabCatalog.Mechanics.recall
  func configure(_ fault: Fault = .none, labs: [LabCatalog.Lab]? = nil, scope: String? = nil,
                 learningSessions: [LabCatalog.SavedSession]? = nil) {
    self.fault = fault
    if let labs { self.labs = labs }
    if let scope { self.scope = scope }
    if let learningSessions { self.learningSessions = learningSessions }
  }
  func changeMechanic() { mechanics = .choice }
  func catalog() throws -> LabCatalog {
    if fault == .catalog { throw ConnectionFailure.unauthorized }
    return .init(storeID: scope, mechanics: mechanics, labs: labs,
                 learningSessions: learningSessions)
  }
  func createLearning(_ mechanic: LabCatalog.Mechanics, _ create: UUID) throws -> SessionID {
    learningCreates.append((mechanic, create))
    let id = try SessionID.forLearningCreation(createID: create)
    sessions[create] = id
    if fault == .createReceipt {
      fault = .none
      throw URLError(.networkConnectionLost)
    }
    return id
  }
  func check(_ id: SessionID, _ command: CommandID, _ action: SessionAction) throws -> Bool {
    checks.append((command, action))
    if fault == .beforeSend {
      fault = .none
      throw URLError(.networkConnectionLost)
    }
    return accepted.contains(command)
  }
  func submit(_ id: SessionID, _ command: CommandID, _ action: SessionAction) throws -> Acceptance {
    sends.append((command, action))
    if accepted.insert(command).inserted { actualTurns += 1 }
    if fault == .sendReceipt {
      fault = .none
      throw URLError(.networkConnectionLost)
    }
    return .init(command: command, revision: 1)
  }
  nonisolated var transport: LabEntryTransport {
    .init(catalog: { try await self.catalog() },
          createLearning: { try await self.createLearning($0, $1) },
          accepted: { try await self.check($0, $1, $2) },
          submit: { try await self.submit($0, $1, $2) })
  }
}

@MainActor
struct LabEntryModelTests {
  private let backend = EntryBackend()
  private let storage = EntryMemoryFixture()

  private func model(open: @escaping @MainActor (SessionID) async throws -> Void = { _ in
  }) -> LabEntryModel {
    .init(transport: backend.transport, persistence: storage.persistence, open: open)
  }

  @Test(arguments: [false, true])
  func practiceRetryAfterOpenAndFailedClearKeepsTheOriginalSourceAndCommand(afterReplacement: Bool) async throws {
    let source = SessionID("learning_" + String(repeating: "b", count: 32))
    var transport = backend.transport
    transport.createPractice = { [backend] mechanic, create, parent in
      #expect(parent == source)
      return try await backend.createLearning(mechanic, create)
    }
    var opened: SessionID?
    storage.failClearAfterOpen = true
    let entry = LabEntryModel(transport: transport, persistence: storage.persistence, open: { id in
      opened = id
      self.storage.failWrite = self.storage.failClearAfterOpen && !afterReplacement
      self.storage.failAfterReplacement = self.storage.failClearAfterOpen && afterReplacement
    })
    await entry.load()
    await #expect(throws: URLError.self) { try await entry.startPractice(from: source) }
    let created = try #require(opened)
    #expect(entry.hasPendingStart)
    storage.failWrite = false
    storage.failAfterReplacement = false
    storage.failClearAfterOpen = false
    // The visible model may already point to the created practice session. Retry recovers
    // the saved source request rather than trying to seed practice from that practice.
    try await entry.startPractice(from: created)
    #expect(entry.showingSession)
    #expect(entry.openSessionID == created)
    #expect(entry.canUseDevelopmentControls)
    #expect(!entry.hasPendingStart)
    #expect(await backend.learningCreates.count == 1)
    #expect(await backend.sends.count == 1)
  }

  @Test func browseIsInertAndStartSendsExactWordsAndLauncherMechanic() async throws {
    var opened: [SessionID] = []
    let entry = model { opened.append($0) }
    await entry.load()
    #expect(entry.catalog?.mechanics == .recall)
    #expect(entry.catalog?.labs.first?.goal == "Its real Goal.")
    entry.openingWords = "  Understand fan-out\nwithout hints.  "
    #expect(await backend.learningCreates.isEmpty)
    #expect(await backend.sends.isEmpty)
    await entry.start()
    #expect(entry.showingSession)
    #expect(entry.hasPendingStart == false)
    #expect(opened.count == 1)
    let creation = try #require(await backend.learningCreates.first)
    #expect(creation.0 == .recall)
    let send = try #require(await backend.sends.first)
    #expect(send.1 == .message("  Understand fan-out\nwithout hints.  "))
    let intent = try #require(storage.writes.first?.pending)
    #expect(intent.createID == creation.1)
    #expect(send.0 == CommandID(intent.commandID))
    #expect(intent.text == "  Understand fan-out\nwithout hints.  ")
  }

  @Test(arguments: [false, true])
  func acceptedGoalIsClearedBeforeReturningToEntry(recovered: Bool) async throws {
    let entry = model()
    await entry.load()
    entry.openingWords = "Understand cache stampedes"
    if recovered { await backend.configure(.sendReceipt) }
    await entry.start()
    if recovered {
      #expect(entry.hasPendingStart)
      #expect(entry.openingWords == "Understand cache stampedes")
      await entry.load()
    }
    try #require(entry.showingSession)
    #expect(entry.openingWords.isEmpty)
    await entry.showEntry()
    #expect(entry.openingWords.isEmpty)
    #expect(entry.canStart == false)
    await entry.start()
    #expect(await backend.learningCreates.count == 1)
    #expect(await backend.actualTurns == 1)
  }

  @Test func unfinishedStartKeepsOpeningWordsUntilRecoveryCompletes() async throws {
    let entry = model { _ in if storage.failOpen { throw URLError(.networkConnectionLost) } }
    await entry.load()
    entry.openingWords = "Keep my goal"
    await entry.start()
    #expect(entry.hasPendingStart)
    #expect(entry.openingWords == "Keep my goal")
    storage.failOpen = false
    await entry.start()
    #expect(entry.showingSession)
    #expect(entry.openingWords.isEmpty)
    #expect(await backend.actualTurns == 1)
  }

  @Test(arguments: [EntryBackend.Fault.createReceipt, .beforeSend, .sendReceipt])
  func relaunchFinishesPersistedStartExactlyOnce(fault: EntryBackend.Fault) async throws {
    let first = model()
    await first.load()
    first.openingWords = "Original learner opening"
    await backend.configure(fault)
    await first.start()
    #expect(first.hasPendingStart)
    #expect(first.error != nil)
    let pending = try #require(storage.records.values.first?.pending)
    await backend.changeMechanic()
    let second = model()
    await second.load()
    #expect(second.showingSession)
    #expect(second.hasPendingStart == false)
    #expect(await backend.sessions.count == 1)
    #expect(await backend.actualTurns == 1)
    #expect(await backend.learningCreates
      .allSatisfy { $0.1 == pending.createID && $0.0 == .recall })
    #expect(await backend.sends
      .allSatisfy { $0.0 == CommandID(pending.commandID) && $0.1 == .message(pending.text) })
    #expect(await backend.sends.count == 1)
  }

  @Test func pendingIntentBeforeCreateIsTheOnlyAutomaticNewTurn() async throws {
    let intent = LabEntryMemory.StartIntent(mechanics: .choice, text: "Already clicked Start",
                                            createID: UUID(), commandID: UUID())
    storage.records[String(repeating: "a", count: 64)] = .init(pending: intent)
    let recovered = model()
    await recovered.load()
    #expect(recovered.showingSession)
    #expect(await backend.learningCreates.first?.1 == intent.createID)
    #expect(await backend.learningCreates.first?.0 == .choice)
    #expect(await backend.sends.first?.0 == CommandID(intent.commandID))
    #expect(await backend.sends.first?.1 == .message(intent.text))
    #expect(await backend.actualTurns == 1)
  }

  @Test func whitespaceOpeningCannotStartAndPersistenceFailureSendsNothing() async throws {
    let entry = model()
    await entry.load()
    entry.openingWords = " \n "
    #expect(entry.canStart == false)
    await entry.start()
    #expect(storage.writes.isEmpty)
    entry.openingWords = "A real goal"
    storage.failWrite = true
    await entry.start()
    #expect(entry.error != nil)
    #expect(await backend.learningCreates.isEmpty)
    #expect(await backend.sends.isEmpty)
    storage.failWrite = false
    await entry.load()
    entry.openingWords = "A real goal"
    await entry.start()
    #expect(await backend.sends.first?.1 == .message("A real goal"))
  }

  @Test func emptyCatalogAndErrorsCanReloadWithoutMutations() async {
    await backend.configure(labs: [])
    let entry = model()
    await entry.load()
    #expect(entry.catalog?.labs.isEmpty == true)
    await backend.configure(.catalog)
    await entry.load()
    #expect(entry.error != nil)
    #expect(entry.busy == false)
    await backend.configure()
    await entry.load()
    #expect(entry.error == nil)
    #expect(await backend.learningCreates.isEmpty)
  }

  @Test func currentThenSavedTimeOrderingAndResumeAreInertIncludingCompleted() async throws {
    let older = LabCatalog.SavedSession(id: .init("learning_" + String(repeating: "1", count: 32)),
                                        mechanics: .choice, createdAt: 1,
                                        updatedAt: 20)
    let newer = LabCatalog.SavedSession(id: .init("learning_" + String(repeating: "2", count: 32)),
                                        mechanics: .recall, createdAt: 1,
                                        updatedAt: 30)
    await backend.configure(learningSessions: [older, newer])
    var opened: [SessionID] = []
    let entry = model { opened.append($0) }
    await entry.load()
    #expect(entry.current?.id == newer.id)
    #expect(entry.showingSession == false)
    await entry.resume(newer)
    #expect(opened == [newer.id])
    #expect(entry.showingSession)
    #expect(await backend.learningCreates.isEmpty)
    #expect(await backend.sends.isEmpty)
    storage.records[String(repeating: "a", count: 64)] = .init(current: older.id.value)
    let restored = model()
    await restored.load()
    #expect(restored.current?.id == older.id)
    #expect(restored.showingSession == false)
  }

  @Test func courseNamespacesNeverRecoverAnotherCoursesStart() async throws {
    let first = model()
    await first.load()
    first.openingWords = "First course goal"
    await backend.configure(.beforeSend)
    await first.start()
    #expect(first.hasPendingStart)
    let firstScope = String(repeating: "a", count: 64)
    await backend.configure(scope: String(repeating: "c", count: 64))
    let otherCourse = model()
    await otherCourse.load()
    #expect(otherCourse.hasPendingStart == false)
    #expect(otherCourse.current == nil)
    #expect(await backend.sends.isEmpty)
    #expect(storage.records[firstScope]?.pending != nil)
  }

  @Test func failedReopenKeepsAcceptedIntentSoRetryNeverCreatesOrSendsAgain() async throws {
    let entry = model { _ in if storage.failOpen { throw URLError(.networkConnectionLost) } }
    await entry.load()
    entry.openingWords = "Reopen goal"
    await entry.start()
    #expect(entry.hasPendingStart)
    #expect(entry.error != nil)
    storage.failOpen = false
    await entry.start()
    #expect(entry.showingSession)
    #expect(await backend.learningCreates.count == 1)
    #expect(await backend.sends.count == 1)
  }

  @Test func staleWindowCannotOverwriteAnotherPendingStart() async throws {
    let first = model()
    let second = model()
    await first.load()
    await second.load()
    first.openingWords = "First window goal"
    second.openingWords = "Second window goal"
    await backend.configure(.beforeSend)
    await first.start()
    let saved = try #require(storage.records.values.first?.pending?.createID)
    await second.start()
    #expect(second.error != nil)
    #expect(storage.records.values.first?.pending?.createID == saved)
    #expect(await backend.learningCreates.count == 1)
    #expect(await backend.sends.isEmpty)
  }

  @Test(arguments: [false, true])
  func storedIdentityIsVerifiedBeforeAnyCommandLookupOrSend(mismatched: Bool) async throws {
    let createID = UUID()
    let session = mismatched ? SessionID("learning_" + String(repeating: "b", count: 32)) :
      try SessionID.forLearningCreation(createID: createID)
    let intent = LabEntryMemory.StartIntent(mechanics: .choice, text: "Goal A opening",
                                            createID: createID, commandID: UUID(),
                                            session: session.value)
    storage.records[String(repeating: "a", count: 64)] = .init(pending: intent)
    let entry = model()
    await entry.load()
    #expect(await backend.learningCreates.isEmpty, "A saved session is never recreated.")
    if mismatched {
      #expect(entry.error != nil)
      #expect(entry.hasPendingStart)
      #expect(entry.canUseDevelopmentControls == false)
      #expect(await backend.checks.isEmpty)
      #expect(await backend.sends.isEmpty)
      #expect(storage.writes.isEmpty)
      #expect(storage.records.values.first?.pending?.session == intent.session)
      #expect(storage.records.values.first?.pending?.commandID == intent.commandID)
    } else {
      #expect(entry.showingSession)
      #expect(await backend.sends.first?.1 == .message(intent.text))
    }
  }

  @Test func savedButMissingIdentityIsKeptWithoutRecreationOrSubmission() async throws {
    let createID = UUID()
    let session = try SessionID.forLearningCreation(createID: createID)
    let intent = LabEntryMemory.StartIntent(mechanics: .recall, text: "Kept",
                                            createID: createID, commandID: UUID(),
                                            session: session.value)
    storage.records[String(repeating: "a", count: 64)] = .init(pending: intent)
    var transport = backend.transport
    transport.accepted = { _, _, _ in throw ConnectionFailure.missing }
    let entry = LabEntryModel(transport: transport, persistence: storage.persistence,
                              open: { _ in })
    await entry.load()
    #expect(entry.error != nil)
    #expect(entry.hasPendingStart)
    #expect(await backend.learningCreates.isEmpty)
    #expect(await backend.sends.isEmpty)
    #expect(storage.writes.isEmpty)
  }

  @Test func developmentActionRechecksAnotherWindowsPersistedIntent() async throws {
    let entry = model()
    await entry.load()
    #expect(entry.canUseDevelopmentControls)
    let intent = LabEntryMemory.StartIntent(mechanics: .choice, text: "Another window's opening",
                                            createID: UUID(), commandID: UUID())
    storage.records[String(repeating: "a", count: 64)] = .init(pending: intent)
    await #expect(throws: ConnectionFailure.self) {
      try await entry.performDevelopmentAction {
        Issue.record("A stale enabled control must not bypass the durable intent.")
      }
    }
    #expect(entry.canUseDevelopmentControls == false)
    #expect(entry.error != nil, "The entry surface must offer Retry after a refused stale switch.")
    #expect(storage.records.values.first?.pending?.commandID == intent.commandID)
    #expect(await backend.learningCreates.isEmpty)
    #expect(await backend.sends.isEmpty)
  }

  @Test func previewInspectionDoesNotRecoverOrBypassAnUnfinishedStart() async throws {
    let intent = LabEntryMemory.StartIntent(mechanics: .choice, text: "Existing opening",
                                            createID: UUID(), commandID: UUID())
    storage.records[String(repeating: "a", count: 64)] = .init(pending: intent)
    let entry = model { _ in Issue.record("Preview cannot open over the existing start.") }
    await entry.load(automaticallyRecoverStart: false)
    #expect(entry.error != nil, "Retry must be reachable while the start is unrestored.")
    #expect(entry.hasPendingStart)
    #expect(entry.canUseDevelopmentControls == false)
    await #expect(throws: ConnectionFailure.self) {
      try await entry.performDevelopmentAction { Issue.record("Preview open must be refused.") }
    }
    #expect(storage.writes.isEmpty)
    #expect(await backend.learningCreates.isEmpty)
    #expect(await backend.checks.isEmpty)
    #expect(await backend.sends.isEmpty)
  }

  @Test func replacementThenWriteFailureLocksDevelopmentUntilAuthoritativeReload() async throws {
    let entry = model()
    await entry.load()
    entry.openingWords = "Replacement goal"
    storage.failAfterReplacement = true
    await entry.start()
    #expect(entry.hasPendingStart == false, "The failed write did not update local memory.")
    #expect(storage.records.values.first?.pending != nil, "The replacement did reach disk.")
    #expect(entry.canUseDevelopmentControls == false)
    await #expect(throws: ConnectionFailure.self) {
      try await entry.performDevelopmentAction {
        Issue.record("Unknown acceptance must not allow a development action.")
      }
    }
    #expect(await backend.learningCreates.isEmpty)
    #expect(await backend.sends.isEmpty)
    storage.failAfterReplacement = false
    await entry.load()
    #expect(entry.showingSession)
    #expect(await backend.actualTurns == 1)
  }

  @Test func corruptMemoryBlocksStartRatherThanReplacingUnknownIntent() async throws {
    storage.failRead = true
    let entry = model()
    await entry.load()
    #expect(entry.error != nil)
    #expect(entry.canUseDevelopmentControls == false)
    #expect(entry.canStart == false)
    await entry.start()
    #expect(await backend.learningCreates.isEmpty)
  }
}
