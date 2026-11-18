import Connection

struct ModelsSettingsTransport: Sendable {
  var load: @Sendable () async throws -> ModelsSettings
  var save: @Sendable (ModelsSettings.Choices) async throws -> ModelsSettings
  var saveKey: @Sendable (String) async throws -> ModelsSettings
  var removeKey: @Sendable () async throws -> ModelsSettings
  var refresh: @Sendable (Bool) async throws -> ModelCatalogRefresh

  init(connection: BackendConnection) {
    load = { try await connection.modelsSettings() }
    save = { try await connection.setModelsSettings($0) }
    saveKey = { try await connection.setMistralKey($0) }
    removeKey = { try await connection.removeMistralKey() }
    refresh = { try await connection.refreshModelCatalog(force: $0) }
  }

  init(load: @escaping @Sendable () async throws -> ModelsSettings,
       save: @escaping @Sendable (ModelsSettings.Choices) async throws -> ModelsSettings,
       saveKey: @escaping @Sendable (String) async throws -> ModelsSettings,
       removeKey: @escaping @Sendable () async throws -> ModelsSettings,
       refresh: @escaping @Sendable (Bool) async throws -> ModelCatalogRefresh = { _ in
         .init(providers: [])
       }) {
    self.load = load
    self.save = save
    self.saveKey = saveKey
    self.removeKey = removeKey
    self.refresh = refresh
  }
}
