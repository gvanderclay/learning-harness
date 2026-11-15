import Connection
import Foundation
import Testing
@testable import Session

@MainActor
struct DeletedSessionLiveBackendTests {
  @Test(
    .enabled(if: ProcessInfo.processInfo.environment["LH_SWIFT_INTEGRATION"] == "1"),
    .timeLimit(.minutes(1))
  )
  func anotherWindowsDeletionReturnsTheOpenWindowToEntry() async throws {
    let environment = ProcessInfo.processInfo.environment
    let baseURL = try #require(environment["LH_BASE_URL"])
    let url = try #require(URL(string: baseURL))
    let backend = BackendConnection(address: .init(
      url: url,
      bearer: try #require(environment["LH_TOKEN"])
    ))
    try await backend.awaitReadiness()
    let id = try await backend.createLearning(recall: false, createID: UUID())
    var memory = LabEntryMemory()
    let session = SessionModel(connection: backend)
    defer { session.close() }
    let entry = LabEntryModel(transport: .init(connection: backend),
                              persistence: .init(read: { _ in memory }, write: { memory = $1 }),
                              session: session)
    await entry.load()
    await entry.openSaved(id)
    try #require(entry.showingSession)
    try #require(session.isConnected)
    try #require(entry.openSessionID == id)
    // A second connection is the other window: the open window hears the terminal SSE.
    let other = BackendConnection(address: .init(
      url: url,
      bearer: try #require(environment["LH_TOKEN"])
    ))
    try await other.delete(id)
    for _ in 0..<200 where entry.showingSession {
      try await Task.sleep(for: .milliseconds(10))
    }
    #expect(!entry.showingSession)
    #expect(entry.openSessionID == nil)
    #expect(session.sessionID == nil)
    #expect(session.entries.isEmpty)
    #expect(!session.isConnecting)
    #expect(!session.isRunning)
    #expect(
      entry.notice != nil,
      "Another window's removal is explicit, not a connection-lost spinner."
    )
    #expect(!entry.savedRows.contains { $0.id == id })
  }
}
