import Connection

struct ModelsSettingsTransport: Sendable {
  var load: @Sendable () async throws -> ModelsSettings
  var save: @Sendable (ModelsSettings.Choices) async throws -> ModelsSettings
  var saveKey: @Sendable (String) async throws -> ModelsSettings
  var removeKey: @Sendable () async throws -> ModelsSettings

  init(connection: BackendConnection) {
    load = { try await connection.modelsSettings() }
    save = { try await connection.setModelsSettings($0) }
    saveKey = { try await connection.setMistralKey($0) }
    removeKey = { try await connection.removeMistralKey() }
  }

  init(load: @escaping @Sendable () async throws -> ModelsSettings,
       save: @escaping @Sendable (ModelsSettings.Choices) async throws -> ModelsSettings,
       saveKey: @escaping @Sendable (String) async throws -> ModelsSettings,
       removeKey: @escaping @Sendable () async throws -> ModelsSettings) {
    self.load = load
    self.save = save
    self.saveKey = saveKey
    self.removeKey = removeKey
  }
}
