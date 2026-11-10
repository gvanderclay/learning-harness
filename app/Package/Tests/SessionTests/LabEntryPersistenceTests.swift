import Connection
import Foundation
import Testing
@testable import Session

struct LabEntryPersistenceTests {
  private var directory: URL {
    URL(fileURLWithPath: #filePath)
      .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
      .deletingLastPathComponent().deletingLastPathComponent()
      .appendingPathComponent(".scratch/tmp/entry-persistence-\(UUID().uuidString)")
  }

  @Test func atomicFileRoundTripKeepsBothIDsPayloadMechanicAndScopePrivate() throws {
    let folder = directory
    defer { try? FileManager.default.removeItem(at: folder) }
    let firstScope = String(repeating: "a", count: 64)
    let otherScope = String(repeating: "b", count: 64)
    let intent = LabEntryMemory.StartIntent(mechanics: .recall,
                                            text: "Original words\n  preserved.", createID: UUID(),
                                            commandID: UUID())
    let store = LabEntryPersistence(directory: folder)
    try store.write(firstScope, .init(pending: intent))
    let reloaded = try LabEntryPersistence(directory: folder).read(firstScope)
    let restored = try #require(reloaded.pending)
    #expect(restored.commandID == intent.commandID)
    #expect(restored.createID == intent.createID)
    #expect(restored.text == intent.text)
    #expect(restored.mechanics == .recall)
    #expect(try store.read(otherScope).pending == nil)
    let path = folder.appendingPathComponent(firstScope).appendingPathExtension("json")
    let attributes = try FileManager.default.attributesOfItem(atPath: path.path)
    #expect(attributes[.posixPermissions] as? Int == 0o600)
    try store.write(firstScope, .init(current: String(repeating: "c", count: 32)))
    #expect(try store.read(firstScope).pending == nil)
    #expect(try store.read(firstScope).current == String(repeating: "c", count: 32))
  }

  /// Legacy lab starts are ignored before any transport call, including the explicit v1
  /// form written during recovery, whether or not creation returned a session ID.
  @MainActor
  @Test(arguments: [0, 1, 2], [false, true])
  func legacyPendingStartIsIgnoredWithoutTransportAndEntryOpensNormally(
    version: Int, hasSession: Bool
  ) async throws {
    let folder = directory
    defer { try? FileManager.default.removeItem(at: folder) }
    let store = LabEntryPersistence(directory: folder)
    let scope = String(repeating: "a", count: 64)
    let learning = LabCatalog.SavedSession(
      id: try SessionID.forLearningCreation(createID: UUID()), mechanics: .choice,
      createdAt: 1, updatedAt: 2, title: "Saved goal"
    )
    var legacy: [String: Any] = [
      "lab": "old-lab", "mechanics": "recall", "text": "Start the probe for this lab.",
      "createID": UUID().uuidString, "commandID": UUID().uuidString,
    ]
    if hasSession { legacy["session"] = String(repeating: "d", count: 32) }
    if version != 0 {
      legacy["version"] = version
      legacy["kind"] = "legacyLab"
    }
    try store.write(scope, .init())
    let path = folder.appendingPathComponent(scope).appendingPathExtension("json")
    try JSONSerialization.data(withJSONObject: ["current": learning.id.value, "pending": legacy])
      .write(to: path)
    let memory = try store.read(scope)
    #expect(memory.pending == nil)
    #expect(memory.current == learning.id.value)

    let backend = EntryBackend()
    await backend.configure(labs: [], learningSessions: [learning])
    let entry = LabEntryModel(transport: backend.transport, persistence: store, open: { _ in
      Issue.record("An ignored legacy start must not open a session.")
    })
    await entry.load()
    #expect(entry.error == nil)
    #expect(entry.hasPendingStart == false)
    #expect(entry.showingSession == false)
    #expect(entry.current?.id == learning.id)
    #expect(entry.canUseDevelopmentControls)
    #expect(entry.openingWords.isEmpty)
    #expect(LabEntryView.sections(for: entry) == [.newGoal, .reload])
    #expect(await backend.learningCreates.isEmpty)
    #expect(await backend.checks.isEmpty)
    #expect(await backend.sends.isEmpty)
  }

  @Test(arguments: [
    #"{"version":1}"#,
    #"{"version":1,"kind":"learning"}"#,
    #"{"version":3,"kind":"legacyLab"}"#,
    #"{"kind":"learning"}"#,
  ])
  func anyLegacyVersionOrKindIsIgnoredBeforePayloadDecode(marker: String) throws {
    let data = Data(#"{"pending":\#(marker)}"#.utf8)
    #expect(try JSONDecoder().decode(LabEntryMemory.self, from: data).pending == nil)
  }

  @Test func newIntentIsVersionedAndBlankOrUnknownMemoryIsRejected() throws {
    let createID = UUID()
    let intent = LabEntryMemory.StartIntent(mechanics: .choice, text: "Exact goal\n  ",
                                            createID: createID, commandID: UUID())
    let data = try JSONEncoder().encode(LabEntryMemory(pending: intent))
    let memory = try JSONDecoder().decode(LabEntryMemory.self, from: data)
    #expect(memory.pending?.version == 2)
    #expect(memory.pending?.kind == .learning)
    #expect(memory.pending?.text == intent.text)
    #expect(try memory.pending?.expectedSessionID() == .forLearningCreation(createID: createID))
    let blank = LabEntryMemory.StartIntent(mechanics: .choice, text: " \n ",
                                           createID: createID, commandID: UUID())
    #expect(throws: (any Error).self) { try blank.validate() }
    var object = try #require(JSONSerialization.jsonObject(with: data) as? [String: Any])
    var pending = try #require(object["pending"] as? [String: Any])
    pending["version"] = 3
    object["pending"] = pending
    #expect(throws: (any Error).self) {
      try JSONDecoder().decode(LabEntryMemory.self,
                               from: JSONSerialization.data(withJSONObject: object))
    }
    pending["version"] = 2
    pending["kind"] = "lab"
    object["pending"] = pending
    #expect(throws: (any Error).self) {
      try JSONDecoder().decode(LabEntryMemory.self,
                               from: JSONSerialization.data(withJSONObject: object))
    }
  }

  @Test func invalidNamespaceCorruptOrOversizedFileNeverBecomesAnEmptyIntent() throws {
    let folder = directory
    defer { try? FileManager.default.removeItem(at: folder) }
    let store = LabEntryPersistence(directory: folder)
    #expect(throws: (any Error).self) { try store.write("../wrong", .init()) }
    let scope = String(repeating: "a", count: 64)
    try store.write(scope, .init())
    let path = folder.appendingPathComponent(scope).appendingPathExtension("json")
    try Data("{truncated".utf8).write(to: path)
    #expect(throws: (any Error).self) { try store.read(scope) }
    try Data(repeating: 32, count: 32_769).write(to: path)
    #expect(throws: (any Error).self) { try store.read(scope) }
  }
}
