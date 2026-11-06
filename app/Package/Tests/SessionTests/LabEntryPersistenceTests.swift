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
    let intent = LabEntryMemory.StartIntent(lab: "catalog-id", mechanics: .recall,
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

  @MainActor
  @Test(arguments: [false, true])
  func unversionedLegacyMemoryDecodesAndRecoversExactPayloadWithoutNewGoalValidation(combiningBoundary: Bool) async throws {
    let text = combiningBoundary ? String(repeating: "e\u{301}", count: 4000) : " \n  "
    let folder = directory
    defer { try? FileManager.default.removeItem(at: folder) }
    let store = LabEntryPersistence(directory: folder)
    let scope = String(repeating: "a", count: 64)
    let createID = UUID()
    let commandID = UUID()
    let session = try SessionID.forCreation(lab: "old-lab", createID: createID)
    let legacy: [String: String] = [
      "lab": "old-lab", "mechanics": "recall", "text": text,
      "createID": createID.uuidString, "commandID": commandID.uuidString,
      "session": session.value,
    ]
    try store.write(scope, .init())
    let path = folder.appendingPathComponent(scope).appendingPathExtension("json")
    let data = try JSONSerialization.data(withJSONObject: ["pending": legacy])
    #expect(data.count <= 32_768)
    try data.write(to: path)
    let intent = try #require(store.read(scope).pending)
    #expect(intent.version == 1)
    #expect(intent.kind == .legacyLab)
    #expect(intent.lab == "old-lab")
    #expect(intent.text == text)
    #expect(intent.createID == createID)
    #expect(intent.commandID == commandID)
    #expect(intent.session == session.value)
    #expect(try intent.expectedSessionID() == session)
    try store.write(scope, .init(pending: intent))
    #expect(try store.read(scope).pending?.text == text)
    #expect(Array(intent.text.utf8) == Array(text.utf8))
    let backend = EntryBackend()
    await backend.configure(labs: [.init(id: "old-lab", name: "Legacy", goal: "", sessions: [])])
    let entry = LabEntryModel(transport: backend.transport, persistence: store, open: { _ in })
    await entry.load()
    #expect(entry.showingSession)
    #expect(await backend.learningCreates.isEmpty)
    #expect(await backend.creates.isEmpty, "The original saved identity is never recreated.")
    let sent = try #require(await backend.sends.first)
    #expect(sent.0 == CommandID(commandID))
    guard case .message(let sentText) = sent.1 else {
      Issue.record("Legacy recovery must send the original opening.")
      return
    }
    #expect(Array(sentText.utf8) == Array(text.utf8))
    #expect(try store.read(scope).pending == nil)
  }

  @Test func newIntentIsVersionedAndBlankOrUnknownKindMemoryIsRejected() throws {
    let createID = UUID()
    let intent = LabEntryMemory.StartIntent(mechanics: .choice, text: "Exact goal\n  ",
                                            createID: createID, commandID: UUID())
    let data = try JSONEncoder().encode(LabEntryMemory(pending: intent))
    let memory = try JSONDecoder().decode(LabEntryMemory.self, from: data)
    #expect(memory.pending?.version == 2)
    #expect(memory.pending?.kind == .learning)
    #expect(memory.pending?.lab == nil)
    #expect(memory.pending?.text == intent.text)
    #expect(try memory.pending?.expectedSessionID() == .forLearningCreation(createID: createID))
    let blank = LabEntryMemory.StartIntent(mechanics: .choice, text: " \n ",
                                           createID: createID, commandID: UUID())
    #expect(throws: (any Error).self) { try blank.validate() }
    let legacyBlank = LabEntryMemory.StartIntent(lab: "legacy", mechanics: .choice, text: "",
                                                 createID: createID, commandID: UUID())
    #expect(throws: (any Error).self) { try legacyBlank.validate() }
    var object = try #require(JSONSerialization.jsonObject(with: data) as? [String: Any])
    var pending = try #require(object["pending"] as? [String: Any])
    pending["version"] = 3
    object["pending"] = pending
    #expect(throws: (any Error).self) {
      try JSONDecoder().decode(LabEntryMemory.self,
                               from: JSONSerialization.data(withJSONObject: object))
    }
    pending["version"] = 2
    pending["kind"] = "legacyLab"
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
