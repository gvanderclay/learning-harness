import Connection
import Foundation
import Testing
@testable import Session

private actor ModelsBackend {
  var choices = ModelsSettings.Choices(tutor: .init(
    provider: "openai",
    id: "tutor",
    thinking: "medium"
  ))
  var saves: [ModelsSettings.Choices] = []
  var keySaves = 0
  var removals = 0
  var failSave = false

  func refuseSaves() { failSave = true }
  func state() -> ModelsSettings {
    .init(
      choices: choices,
      providers: [
        .init(id: "openai", name: "ChatGPT", available: true),
        .init(id: "mistral", name: "Mistral", available: true),
        .init(id: "unavailable", name: "Unavailable", available: false)
      ],
      models: [
        .init(
          provider: "openai",
          id: "tutor",
          name: "Tutor",
          image: true,
          thinking: ["off", "medium"]
        ),
        .init(
          provider: "mistral",
          id: "image",
          name: "Image model",
          image: true,
          thinking: ["off", "high"]
        ),
        .init(provider: "mistral", id: "text", name: "Text model", image: false, thinking: ["off"]),
        .init(
          provider: "unavailable",
          id: "model",
          name: "Unavailable model",
          image: true,
          thinking: ["off"]
        )
      ]
    )
  }
  func save(_ choices: ModelsSettings.Choices) throws -> ModelsSettings {
    saves.append(choices)
    if failSave { throw ConnectionFailure.invalid("Choose a supported thinking level in Settings.")
    }
    self.choices = choices
    return state()
  }
  func saveKey(_ key: String) -> ModelsSettings {
    keySaves += 1
    return state()
  }
  func removeKey() -> ModelsSettings {
    removals += 1
    return state()
  }
  nonisolated var transport: ModelsSettingsTransport {
    .init(
      load: { await self.state() }, save: { try await self.save($0) },
      saveKey: { await self.saveKey($0) }, removeKey: { await self.removeKey() }
    )
  }
}

@MainActor
struct ModelsSettingsModelTests {
  @Test func choicesSaveOnlyValidAvailableModelsAndAuxiliaryThinkingFollowsTutor() async {
    let backend = ModelsBackend()
    let model = ModelsSettingsModel(transport: backend.transport)
    await model.choose("mistral/image", for: .tutor)
    #expect(await backend.saves.isEmpty)
    await model.load()
    #expect(model.selection(.checker) == nil)
    #expect(model.effective(.checker) == model.selection(.tutor))
    await model.think("off", for: .checker)
    await model.choose("unavailable/model", for: .tutor)
    await model.choose("mistral/text", for: .reading)
    #expect(await backend.saves.isEmpty)
    await model.choose("mistral/image", for: .checker)
    #expect(model.selection(.checker)?.thinking == "high")
    await model.think("medium", for: .checker)
    #expect(await backend.saves.count == 1, "Unsupported thinking is never posted")
    await model.choose("", for: .checker)
    #expect(model.selection(.checker) == nil)
    await model.choose("mistral/image", for: .tutor)
    #expect(model.effective(.reading)?.provider == "mistral")
    #expect(model.effective(.reading)?.thinking == "high")
    await model.choose("mistral/image", for: .reading)
    #expect(model.selection(.reading)?.id == "image")
  }

  @Test func refusedSaveKeepsLastConfirmedChoices() async {
    let backend = ModelsBackend()
    let model = ModelsSettingsModel(transport: backend.transport)
    await model.load()
    let before = model.settings
    await backend.refuseSaves()
    await model.choose("mistral/image", for: .tutor)
    #expect(model.settings == before)
    #expect(model.error == "Choose a supported thinking level in Settings.")
    #expect(model.busy == false)
  }

  @Test func keyMutationReturnsConfirmedSuccessWithoutAddingSecretToSettings() async {
    let backend = ModelsBackend()
    let model = ModelsSettingsModel(transport: backend.transport)
    let secret = "synthetic-private-mistral-key"
    #expect(await model.saveKey(secret))
    #expect(await backend.keySaves == 1)
    #expect(String(describing: model.settings).contains(secret) == false)
    await model.removeKey()
    #expect(await backend.removals == 1)
  }

  @Test func rejectedBusyKeySaveDoesNotClaimPersistenceOrClearTheField() async {
    let backend = ModelsBackend()
    let entered = AsyncStream<Void>.makeStream()
    let release = AsyncStream<Void>.makeStream()
    var transport = backend.transport
    transport.load = {
      entered.continuation.yield(())
      for await _ in release.stream { break }
      return await backend.state()
    }
    let model = ModelsSettingsModel(transport: transport)
    let loading = Task { await model.load() }
    for await _ in entered.stream { break }
    #expect(model.busy)
    #expect(await model.saveKey("not-saved") == false)
    #expect(await backend.keySaves == 0)
    release.continuation.yield(())
    await loading.value
    #expect(model.busy == false)
  }
}
