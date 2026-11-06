import Connection
import Foundation

struct LabEntryTransport: Sendable {
  var catalog: @Sendable () async throws -> LabCatalog
  var create: @Sendable (String, LabCatalog.Mechanics, UUID) async throws -> SessionID
  var createLearning: @Sendable (LabCatalog.Mechanics, UUID) async throws -> SessionID
  var accepted: @Sendable (SessionID, CommandID, SessionAction) async throws -> Bool
  var submit: @Sendable (SessionID, CommandID, SessionAction) async throws -> Acceptance

  init(connection: BackendConnection) {
    catalog = { try await connection.catalog() }
    create = { try await connection.create(lab: $0, recall: $1 == .recall, createID: $2) }
    createLearning = { try await connection.createLearning(recall: $0 == .recall, createID: $1) }
    accepted = { try await connection.commandAccepted($0, id: $1, action: $2) }
    submit = { try await connection.submit($0, id: $1, action: $2) }
  }

  init(catalog: @escaping @Sendable () async throws -> LabCatalog,
       create: @escaping @Sendable (String, LabCatalog.Mechanics, UUID) async throws -> SessionID,
       accepted: @escaping @Sendable (SessionID, CommandID, SessionAction) async throws -> Bool,
       submit: @escaping @Sendable (SessionID, CommandID, SessionAction) async throws
         -> Acceptance,
       createLearning: @escaping @Sendable (LabCatalog.Mechanics, UUID) async throws
         -> SessionID = {
           _, _ in throw ConnectionFailure.invalidResponse
         }) {
    self.catalog = catalog
    self.create = create
    self.createLearning = createLearning
    self.accepted = accepted
    self.submit = submit
  }
}
