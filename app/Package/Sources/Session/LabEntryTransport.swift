import Connection
import Foundation

struct LabEntryTransport: Sendable {
  var delete: @Sendable (SessionID) async throws -> Void = { _ in
    throw ConnectionFailure.invalidResponse }
  var catalog: @Sendable () async throws -> LabCatalog
  var createLearning: @Sendable (LabCatalog.Mechanics, UUID) async throws -> SessionID
  var createPractice: @Sendable (LabCatalog.Mechanics, UUID, SessionID) async throws -> SessionID
  var accepted: @Sendable (SessionID, CommandID, SessionAction) async throws -> Bool
  var submit: @Sendable (SessionID, CommandID, SessionAction) async throws -> Acceptance

  init(connection: BackendConnection) {
    delete = { try await connection.delete($0) }
    catalog = { try await connection.catalog() }
    createLearning = { try await connection.createLearning(recall: $0 == .recall, createID: $1) }
    createPractice = { try await connection.createLearning(
      recall: $0 == .recall,
      createID: $1,
      practiceFrom: $2
    ) }
    accepted = { try await connection.commandAccepted($0, id: $1, action: $2) }
    submit = { try await connection.submit($0, id: $1, action: $2) }
  }

  init(catalog: @escaping @Sendable () async throws -> LabCatalog,
       createLearning: @escaping @Sendable (LabCatalog.Mechanics, UUID) async throws
         -> SessionID,
       accepted: @escaping @Sendable (SessionID, CommandID, SessionAction) async throws -> Bool,
       submit: @escaping @Sendable (SessionID, CommandID, SessionAction) async throws
         -> Acceptance) {
    self.createPractice = { _, _, _ in throw ConnectionFailure.invalidResponse }
    self.catalog = catalog
    self.createLearning = createLearning
    self.accepted = accepted
    self.submit = submit
  }
}
