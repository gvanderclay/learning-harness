import Connection
import Foundation

struct LabEntryMemory: Codable {
  var current: String?
  var pending: StartIntent?

  init(current: String? = nil, pending: StartIntent? = nil) {
    self.current = current
    self.pending = pending
  }

  private enum CodingKeys: String, CodingKey { case current, pending }

  init(from decoder: any Decoder) throws {
    let values = try decoder.container(keyedBy: CodingKeys.self)
    current = try values.decodeIfPresent(String.self, forKey: .current)
    // Legacy selected-lab starts were removed (docs/decisions.md §21). An unfinished one
    // (missing version, version 1, or kind `legacyLab`) is ignored rather than recovered: it is never
    // created, checked or sent, and is never reinterpreted as learning. Anything else must
    // decode as a valid learning intent.
    if let marker = try values.decodeIfPresent(LegacyMarker.self, forKey: .pending),
       marker.isLegacy {
      pending = nil
    } else {
      pending = try values.decodeIfPresent(StartIntent.self, forKey: .pending)
    }
  }

  private struct LegacyMarker: Decodable {
    let version: Int?
    let kind: String?
    var isLegacy: Bool { version == nil || version == 1 || kind == "legacyLab" }
  }

  struct StartIntent: Codable {
    enum Kind: String, Codable { case learning }
    let version: Int
    let kind: Kind
    let mechanics: LabCatalog.Mechanics
    let text: String
    let createID: UUID
    let commandID: UUID
    let practiceFrom: String?
    var session: String?

    init(mechanics: LabCatalog.Mechanics, text: String, createID: UUID, commandID: UUID,
         session: String? = nil, practiceFrom: String? = nil) {
      self.practiceFrom = practiceFrom
      version = 2
      kind = .learning
      self.mechanics = mechanics
      self.text = text
      self.createID = createID
      self.commandID = commandID
      self.session = session
    }

    private enum CodingKeys: String, CodingKey {
      case version, kind, lab, mechanics, text, createID, commandID, session, practiceFrom
    }

    init(from decoder: any Decoder) throws {
      let values = try decoder.container(keyedBy: CodingKeys.self)
      version = try values.decode(Int.self, forKey: .version)
      guard version == 2 else { throw ConnectionFailure.invalidResponse }
      kind = try values.decode(Kind.self, forKey: .kind)
      guard try !values.contains(.lab) || values.decodeNil(forKey: .lab) else {
        throw ConnectionFailure.invalidResponse
      }
      mechanics = try values.decode(LabCatalog.Mechanics.self, forKey: .mechanics)
      text = try values.decode(String.self, forKey: .text)
      createID = try values.decode(UUID.self, forKey: .createID)
      commandID = try values.decode(UUID.self, forKey: .commandID)
      practiceFrom = try values.decodeIfPresent(String.self, forKey: .practiceFrom)
      session = try values.decodeIfPresent(String.self, forKey: .session)
      try validate()
    }

    func encode(to encoder: any Encoder) throws {
      var values = encoder.container(keyedBy: CodingKeys.self)
      try values.encode(version, forKey: .version)
      try values.encode(kind, forKey: .kind)
      try values.encode(mechanics, forKey: .mechanics)
      try values.encode(text, forKey: .text)
      try values.encode(createID, forKey: .createID)
      try values.encode(commandID, forKey: .commandID)
      try values.encodeIfPresent(session, forKey: .session)
      try values.encodeIfPresent(practiceFrom, forKey: .practiceFrom)
    }

    func validate() throws {
      if let practiceFrom,
         !SessionID(practiceFrom).isValid { throw ConnectionFailure.invalidResponse }
      guard text.count <= 4000, !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
      else { throw ConnectionFailure.invalidResponse }
    }

    func expectedSessionID() throws -> SessionID {
      try .forLearningCreation(createID: createID)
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
