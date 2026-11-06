import Connection
import Foundation
import Testing
@testable import Session

@MainActor
struct LabEntryLiveBackendTests {
  @Test(
    .enabled(if: ProcessInfo.processInfo.environment["LH_SWIFT_INTEGRATION"] == "1"),
    .timeLimit(.minutes(1))
  )
  func entryUsesGeneratedCatalogAndPreservesCompletedSessionWithoutATurnOnResume() async throws {
    let environment = ProcessInfo.processInfo.environment
    let address = try #require(environment["LH_BASE_URL"])
    let url = try #require(URL(string: address))
    let token = try #require(environment["LH_TOKEN"])
    let backend = BackendConnection(address: .init(url: url, bearer: token))
    try await backend.awaitReadiness()
    let directory = URL(fileURLWithPath: #filePath)
      .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
      .deletingLastPathComponent().deletingLastPathComponent()
      .appendingPathComponent(".scratch/tmp/entry-integration-\(UUID().uuidString)")
    defer { try? FileManager.default.removeItem(at: directory) }
    let persistence = LabEntryPersistence(directory: directory)
    let session = SessionModel(connection: backend)
    defer { session.close() }
    let entry = LabEntryModel(transport: .init(connection: backend), persistence: persistence,
                              open: { try await session.open($0) })
    await entry.load()
    let catalog = try #require(entry.catalog)
    let lab = try #require(catalog.labs.first)
    #expect(lab.goal == "Explain concurrent cache misses.")
    entry.select(lab)
    let existingIDs = catalog.labs.flatMap(\.sessions).map(\.id)
    let opening = "Probe my understanding of simultaneous misses — exactly these words."
    entry.openingWords = opening
    await entry.start()
    #expect(entry.error == nil)
    #expect(entry.showingSession)
    let id = try #require(session.sessionID)
    #expect(existingIDs.contains(id) == false)
    let pending = try await settled(backend, id)
    #expect(pending.history.filter {
      if case .text(_, .learner, opening, _) = $0 { return true }
      return false
    }.count == 1)
    let first = try #require(pending.history.compactMap { item -> QuestionID? in
      if case .question(let id, _, nil, nil, _) = item { return id }
      return nil
    }.first)
    // The launched catalog config chooses the mechanic; this faux launcher chooses choice.
    #expect(try await backend.catalog().labs.flatMap(\.sessions).first { $0.id == id }?
      .mechanics == catalog.mechanics)
    _ = try await backend.submit(id, id: .init(UUID()), action: .answer(first, .skip))
    let next = try await settled(backend, id)
    let ask = try #require(next.history.compactMap { item -> QuestionID? in
      if case .question(let id, _, nil, nil, _) = item { return id }
      return nil
    }.first)
    _ = try await backend.submit(id, id: .init(UUID()), action: .answer(ask, .skip))
    let completed = try await settled(backend, id)
    #expect(completed.phase == .plan)
    let restoredSession = SessionModel(connection: backend)
    defer { restoredSession.close() }
    let restored = LabEntryModel(transport: .init(connection: backend), persistence: persistence,
                                 open: { try await restoredSession.open($0) })
    await restored.load()
    #expect(restored.current?.id == id)
    #expect(restored.current?.completed == true)
    #expect(restored.showingSession == false)
    #expect(restoredSession.sessionID == nil)
    await restored.resume(try #require(restored.current))
    #expect(restoredSession.teacherReady)
    #expect(restoredSession.canSend == false)
    #expect(restoredSession.canContinue == false)
    #expect(restoredSession.canAnswer == false)
    let afterResume = try await backend.open(id)
    #expect(afterResume.history == completed.history)
    #expect(afterResume.revision == completed.revision)
    #expect(afterResume.continuation == nil)
  }

  private func settled(_ backend: BackendConnection,
                       _ id: SessionID) async throws -> SessionSnapshot {
    for try await update in try await backend.watch(id) {
      if case .ended = update { return try await backend.open(id) }
    }
    throw ConnectionFailure.invalidResponse
  }
}
