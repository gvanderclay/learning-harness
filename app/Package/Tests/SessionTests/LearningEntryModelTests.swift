import Connection
import Foundation
import Testing
@testable import Session

@MainActor
struct LearningEntryModelTests {
  private let backend = EntryBackend()

  private func makeModel(open: @escaping @MainActor (SessionID) async throws -> Void = { _ in
  }) -> (LabEntryModel, LearningMemoryFixture) {
    let fixture = LearningMemoryFixture()
    let entry = LabEntryModel(transport: backend.transport, persistence: fixture.persistence,
                              open: open)
    return (entry, fixture)
  }

  @Test func emptyCatalogStillStartsOnlyOnExplicitNonblankSend() async throws {
    await backend.configure(labs: [])
    let (entry, storage) = makeModel()
    await entry.load()
    for text in ["", " \n\t ", String(repeating: "a", count: 4001)] {
      entry.openingWords = text
      #expect(entry.canStart == false)
      await entry.start()
    }
    #expect(storage.writes.isEmpty)
    #expect(await backend.learningCreates.isEmpty)
    entry.openingWords = String(repeating: "a", count: 4000)
    #expect(entry.canStart, "Exactly 4,000 characters remain valid.")
    let text = "  Understand consistency\nwithout selecting a lab.  "
    entry.openingWords = text
    #expect(entry.canStart)
    #expect(await backend.learningCreates.isEmpty, "Typing never creates.")
    await entry.start()
    #expect(entry.showingSession)
    #expect(await backend.creates.isEmpty, "No synthetic lab or legacy create.")
    #expect(await backend.learningCreates.count == 1)
    let intent = try #require(storage.writes.first?.pending)
    #expect(intent.version == 2)
    #expect(intent.kind == .learning)
    #expect(intent.lab == nil)
    #expect(intent.text == text)
    #expect(await backend.sends.first?.1 == .message(text))
    #expect(await backend.sends.first?.0 == CommandID(intent.commandID))
    #expect(storage.memory.current == (try intent.expectedSessionID()).value)
  }

  @Test(arguments: [EntryBackend.Fault.createReceipt, .beforeSend, .sendReceipt])
  func lostReceiptRecoveryRetainsOriginalIDsMechanicsAndPayload(fault: EntryBackend
    .Fault) async throws {
    await backend.configure(fault, labs: [])
    let (first, storage) = makeModel()
    await first.load()
    first.openingWords = " \nMy exact goal. \t"
    await first.start()
    let intent = try #require(storage.memory.pending)
    #expect(first.hasPendingStart)
    #expect(first.canUseDevelopmentControls == false)
    // Edits cannot replace the persisted payload, even programmatically.
    first.openingWords = ""
    #expect(first.canStart)
    await backend.changeMechanic()
    let restored = LabEntryModel(transport: backend.transport, persistence: storage.persistence,
                                 open: { _ in })
    await restored.load()
    #expect(restored.showingSession)
    #expect(storage.memory.pending == nil)
    #expect(await backend.learningCreates.allSatisfy { $0.0 == .recall && $0.1 == intent.createID })
    #expect(await backend.sessions.count == 1)
    #expect(await backend.actualTurns == 1)
    #expect(await backend.sends.count == 1)
    #expect(await backend.sends.first?.1 == .message(intent.text))
    #expect(await backend.sends.first?.0 == CommandID(intent.commandID))
    #expect(await backend.creates.isEmpty)
  }

  @Test func resumeIncludesNeutralAndLegacyWithoutSendingAndHonorsRememberedID() async throws {
    let learning = LabCatalog.SavedSession(id: try .forLearningCreation(createID: UUID()),
                                           mechanics: .recall, completed: true,
                                           createdAt: 1, updatedAt: 30,
                                           title: "Understand replication", revision: 8)
    let legacy = LabCatalog.SavedSession(id: .init(String(repeating: "a", count: 32)),
                                         mechanics: .choice, completed: false,
                                         createdAt: 1, updatedAt: 20)
    await backend.configure(labs: [.init(id: "old", name: "Old lab", goal: "", sessions: [legacy])],
                            learningSessions: [learning])
    var opened: [SessionID] = []
    let (entry, storage) = makeModel { opened.append($0) }
    await entry.load()
    #expect(entry.current?.id == learning.id)
    #expect(entry.current?.title == learning.title)
    #expect(entry.currentLab == nil)
    await entry.resume(learning)
    #expect(opened == [learning.id])
    await entry.showEntry()
    #expect(entry.current?.id == learning.id)
    await entry.resume(legacy)
    #expect(opened == [learning.id, legacy.id])
    await entry.showEntry()
    #expect(entry.current?.id == legacy.id)
    #expect(entry.currentLab?.id == "old")
    #expect(storage.memory.current == legacy.id.value)
    #expect(await backend.sends.isEmpty)
    #expect(await backend.learningCreates.isEmpty)
    #expect(await backend.creates.isEmpty)
  }

  @Test(arguments: [false, true])
  func wrongIdentityOrUnknownAcceptanceKeepsNeutralIntentLocked(wrongIdentity: Bool) async throws {
    let (entry, storage) = makeModel()
    let createID = UUID()
    let expected = try SessionID.forLearningCreation(createID: createID)
    let session = wrongIdentity ? try SessionID
      .forCreation(lab: "wrong", createID: createID) : expected
    let intent = LabEntryMemory.StartIntent(mechanics: .choice, text: "Original opening",
                                            createID: createID, commandID: UUID(),
                                            session: session.value)
    storage.memory.pending = intent
    await backend.configure(.beforeSend, labs: [])
    await entry.load()
    #expect(entry.hasPendingStart)
    #expect(entry.error != nil)
    #expect(entry.canUseDevelopmentControls == false)
    #expect(storage.memory.pending?.createID == intent.createID)
    #expect(storage.memory.pending?.commandID == intent.commandID)
    #expect(storage.memory.pending?.text == intent.text)
    #expect(await backend.learningCreates.isEmpty)
    #expect(await backend.sends.isEmpty)
    if wrongIdentity { #expect(await backend.checks.isEmpty) }
    await #expect(throws: ConnectionFailure.self) {
      try await entry.performDevelopmentAction { Issue.record("Must stay locked.") }
    }
  }

  @Test func staleNeutralWindowCannotReplaceAnotherWindowsUncertainStart() async throws {
    let storage = LearningMemoryFixture()
    let first = LabEntryModel(transport: backend.transport, persistence: storage.persistence,
                              open: { _ in })
    let stale = LabEntryModel(transport: backend.transport, persistence: storage.persistence,
                              open: { _ in Issue.record("Stale window must not open.") })
    await first.load()
    await stale.load()
    first.openingWords = "First exact goal"
    stale.openingWords = "A different goal"
    await backend.configure(.beforeSend)
    await first.start()
    let original = try #require(storage.memory.pending)
    await stale.start()
    #expect(stale.error != nil)
    #expect(stale.canUseDevelopmentControls == false)
    #expect(storage.memory.pending?.createID == original.createID)
    #expect(storage.memory.pending?.commandID == original.commandID)
    #expect(storage.memory.pending?.text == original.text)
    #expect(await backend.learningCreates.count == 1)
    #expect(await backend.sends.isEmpty)
  }

  @Test func failedOpenRetainsAcceptedNeutralIntentUntilOriginalRetrySucceeds() async throws {
    let storage = LearningMemoryFixture()
    storage.failOpen = true
    let entry = LabEntryModel(transport: backend.transport, persistence: storage.persistence,
                              open: { _ in
                                if storage.failOpen { throw URLError(.networkConnectionLost) } })
    await entry.load()
    entry.openingWords = "Goal"
    await entry.start()
    #expect(entry.hasPendingStart)
    let command = storage.memory.pending?.commandID
    entry.openingWords = "Not a replacement goal"
    storage.failOpen = false
    await entry.start()
    #expect(entry.showingSession)
    #expect(await backend.learningCreates.count == 1)
    #expect(await backend.sends.count == 1)
    #expect(await backend.sends.first?.0.value == command)
  }
}

@MainActor
private final class LearningMemoryFixture {
  var memory = LabEntryMemory()
  var failOpen = false
  var writes: [LabEntryMemory] = []
  var persistence: LabEntryPersistence {
    .init(read: { _ in self.memory }, write: { _, next in
      self.memory = next
      self.writes.append(next)
    })
  }
}
