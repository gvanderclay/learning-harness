import Connection

struct PdfModelTransport: Sendable {
  var load: @Sendable () async throws -> PdfModelStatus
  var start: @Sendable (String, PdfModelStatus.Identity) async throws -> PdfModelStatus
  var cancel: @Sendable (String) async throws -> PdfModelStatus
  init(connection: BackendConnection) {
    load = { try await connection.pdfModel() }
    start = { try await connection.startPdfModel(id: $0, model: $1) }
    cancel = { try await connection.cancelPdfModel(id: $0) }
  }
  init(load: @escaping @Sendable () async throws -> PdfModelStatus,
       start: @escaping @Sendable (String, PdfModelStatus.Identity) async throws -> PdfModelStatus,
       cancel: @escaping @Sendable (String) async throws -> PdfModelStatus) {
    self.load = load; self.start = start; self.cancel = cancel
  }
}
