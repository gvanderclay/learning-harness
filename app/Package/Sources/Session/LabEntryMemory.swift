import Connection
import Foundation

struct LabEntryMemory: Codable {
  var current: String?
  var pending: StartIntent?

  struct StartIntent: Codable {
    enum Kind: String, Codable { case legacyLab, learning }
    let version: Int
    let kind: Kind
    let lab: String?
    let mechanics: LabCatalog.Mechanics
    let text: String
    let createID: UUID
    let commandID: UUID
    var session: String?

    init(lab: String? = nil, mechanics: LabCatalog.Mechanics, text: String,
         createID: UUID, commandID: UUID, session: String? = nil) {
      version = 2
      kind = lab == nil ? .learning : .legacyLab
      self.lab = lab
      self.mechanics = mechanics
      self.text = text
      self.createID = createID
      self.commandID = commandID
      self.session = session
    }

    private enum CodingKeys: String, CodingKey {
      case version, kind, lab, mechanics, text, createID, commandID, session
    }

    init(from decoder: any Decoder) throws {
      let values = try decoder.container(keyedBy: CodingKeys.self)
      version = try values.decodeIfPresent(Int.self, forKey: .version) ?? 1
      guard version == 1 || version == 2 else { throw ConnectionFailure.invalidResponse }
      lab = try values.decodeIfPresent(String.self, forKey: .lab)
      // Unversioned v1 files are always legacy. Never reinterpret an old pending
      // request as learning, normalize its text, or mint replacement identities.
      kind = version == 1 ? .legacyLab : try values.decode(Kind.self, forKey: .kind)
      guard (kind == .legacyLab && lab != nil) || (kind == .learning && lab == nil) else {
        throw ConnectionFailure.invalidResponse
      }
      mechanics = try values.decode(LabCatalog.Mechanics.self, forKey: .mechanics)
      text = try values.decode(String.self, forKey: .text)
      createID = try values.decode(UUID.self, forKey: .createID)
      commandID = try values.decode(UUID.self, forKey: .commandID)
      session = try values.decodeIfPresent(String.self, forKey: .session)
      try validate()
    }

    func validate() throws {
      guard text.count <= 4000, !text.isEmpty,
            lab.map({ $0.count <= 200 }) ?? true,
            kind != .learning || !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
      else { throw ConnectionFailure.invalidResponse }
    }

    func expectedSessionID() throws -> SessionID {
      if let lab { return try .forCreation(lab: lab, createID: createID) }
      return try .forLearningCreation(createID: createID)
    }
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
      try memory.pending?.validate()
      return memory
    }
    write = { scope, memory in
      let url = try path(scope)
      try memory.pending?.validate()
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
