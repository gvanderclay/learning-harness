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
