import Connection
import Foundation

struct LabEntryMemory: Codable {
  var current: String?
  var pending: StartIntent?

  struct StartIntent: Codable {
    let lab: String
    let mechanics: LabCatalog.Mechanics
    let text: String
    let createID: UUID
    let commandID: UUID
    var session: String?
  }
}

/// One bounded intent per canonical course root, not a draft/history store.
/// Atomic replacement survives process termination; power-loss durability is not claimed.
struct LabEntryPersistence {
  var read: (String) throws -> LabEntryMemory
  var write: (String, LabEntryMemory) throws -> Void

  init(directory: URL) {
    func path(_ scope: String) throws -> URL {
      guard scope.count == 64, scope.utf8.allSatisfy({
        (48...57).contains($0) || (97...102).contains($0)
      }) else { throw ConnectionFailure.invalidResponse }
      return directory.appendingPathComponent(scope).appendingPathExtension("json")
    }
    read = { scope in
      let url = try path(scope)
      guard FileManager.default.fileExists(atPath: url.path) else { return LabEntryMemory() }
      let data = try Data(contentsOf: url)
      guard data.count <= 32_768 else { throw ConnectionFailure.invalidResponse }
      let memory = try JSONDecoder().decode(LabEntryMemory.self, from: data)
      if let pending = memory.pending {
        guard pending.text.count <= 4000, !pending.text.isEmpty, pending.lab.count <= 200 else {
          throw ConnectionFailure.invalidResponse
        }
      }
      return memory
    }
    write = { scope, memory in
      let url = try path(scope)
      let data = try JSONEncoder().encode(memory)
      guard data.count <= 32_768 else { throw ConnectionFailure.invalidResponse }
      try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true,
                                              attributes: [.posixPermissions: 0o700])
      try data.write(to: url, options: .atomic)
      try FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: url.path)
    }
  }

  init(read: @escaping (String) throws -> LabEntryMemory,
       write: @escaping (String, LabEntryMemory) throws -> Void) {
    self.read = read
    self.write = write
  }

  static var application: Self {
    Self(directory: URL.applicationSupportDirectory
      .appendingPathComponent("LearningHarness/entry", isDirectory: true))
  }
}
