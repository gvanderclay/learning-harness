import Connection
import Foundation
import Testing

struct PdfLiveBackendTests {
  @Test(.enabled(if: ProcessInfo.processInfo.environment["LH_SWIFT_INTEGRATION"] == "1"),
        .timeLimit(.minutes(1)))
  func generatedClientReadsSyntheticPdfAndAcquiresFakeModel() async throws {
    let env = ProcessInfo.processInfo.environment
    let address = try #require(env["LH_BASE_URL"])
    let url = try #require(URL(string: address))
    let token = try #require(env["LH_TOKEN"])
    let path = try #require(env["LH_PDF_FIXTURE"])
    let backend = BackendConnection(address: .init(url: url, bearer: token))
    let unauthorized = BackendConnection(address: .init(url: url, bearer: "wrong"))
    await #expect(throws: ConnectionFailure.self) { _ = try await unauthorized.pdfModel() }
    let before = try await backend.pdfModel()
    #expect(before.model.name == "EmbeddingGemma 2")
    let id = UUID().uuidString
    _ = try await backend.startPdfModel(id: id, model: before.model)
    _ = try await backend.startPdfModel(id: id, model: before.model)
    #expect(try await backend.pdfModel().state == .ready)
    let folders = try await backend.allowedFolders()
    _ = try await backend
      .setAllowedFolders(folders.folders
        .map(\.path) + [(path as NSString).deletingLastPathComponent])
    let session = try await backend.createLearning(recall: false, createID: UUID())
    _ = try await backend.submit(session, id: .init(UUID()),
                                 action: .message("PDF_FIXTURE " + path))
    for try await event in try await backend.watch(session) {
      if case .ended = event { break }
    }
    let snapshot = try await backend.open(session)
    let read = try #require(snapshot.history.compactMap { item -> SourceRead? in
      if case .sourceRead(_, let source) = item, source.tool == .pdf { return source }
      return nil
    }.first)
    #expect(read.text.contains("PDF reading complete"))
    #expect(read.text.contains("VERIFIED"))
    #expect(read.target == path)
    #expect(try await backend.open(session).history == snapshot.history)
  }
}
