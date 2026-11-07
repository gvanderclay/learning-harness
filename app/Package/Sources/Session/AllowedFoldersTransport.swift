import Connection
import Foundation

struct AllowedFoldersTransport: Sendable {
  var load: @Sendable () async throws -> AllowedFolders
  var save: @Sendable ([String]) async throws -> AllowedFolders

  init(connection: BackendConnection) {
    load = { try await connection.allowedFolders() }
    save = { try await connection.setAllowedFolders($0) }
  }

  init(load: @escaping @Sendable () async throws -> AllowedFolders,
       save: @escaping @Sendable ([String]) async throws -> AllowedFolders) {
    self.load = load
    self.save = save
  }
}
