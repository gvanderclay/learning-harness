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
  var failKey = false
  var claudeAvailable = true
  var claudeStatus = "Version 2.1.322. Sign-in is not checked."
  func configureClaude(available: Bool, status: String) {
    claudeAvailable = available; claudeStatus = status }
  var mistralAvailable = true
  var problem: String?
  var heldSave: AsyncStream<Void>?
  let saveEntered = AsyncStream<Void>.makeStream()
  func configure(mistralAvailable: Bool = true, failKey: Bool = false, problem: String? = nil) {
    self.mistralAvailable = mistralAvailable; self.failKey = failKey; self.problem = problem
  }
  func holdSave(_ stream: AsyncStream<Void>) { heldSave = stream }
  func reachedSave() async { for await _ in saveEntered.stream { return } }

  func refuseSaves() { failSave = true }
  func state() -> ModelsSettings {
    .init(
      choices: choices,
      defaults: .init(tutor: .init(provider: "openai", id: "tutor", thinking: "medium")),
      providers: [
        .init(id: "openai", name: "ChatGPT", available: true, billing: .plan),
        .init(id: "mistral", name: "Mistral", available: mistralAvailable, billing: .perUse),
        .init(
          id: "claude-code",
          name: "Claude Code",
          available: claudeAvailable,
          reason: claudeStatus,
          billing: .cli
        ),
        .init(id: "unavailable", name: "Unavailable", available: false)
      ],
      models: [
        .init(
          provider: "claude-code",
          id: "sonnet",
          name: "Claude Sonnet",
          image: true,
          thinking: ["low", "medium", "high", "xhigh", "max"],
          defaultThinking: "medium",
          recommended: true
        ),
        .init(
          provider: "openai",
          id: "tutor",
          name: "Tutor",
          image: true,
          thinking: ["off", "medium"], defaultThinking: "medium", recommended: true
        ),
        .init(
          provider: "mistral",
          id: "image",
          name: "Image model",
          image: true,
          thinking: ["off", "high"],
          defaultThinking: "high", recommended: true, price: .init(input: 1.5, output: 7.5)
        ),
        .init(
          provider: "mistral",
          id: "text",
          name: "Text model",
          image: false,
          thinking: ["off"],
          price: .init(input: 0, output: 0)
        ),
        .init(
          provider: "openai",
          id: "other",
          name: "Other model",
          image: true,
          thinking: ["high", "off", "medium"],
          defaultThinking: "medium"
        ),
        .init(
          provider: "unavailable",
          id: "model",
          name: "Unavailable model",
          image: true,
          thinking: ["off"]
        )
      ], problem: problem
    )
  }
  func save(_ choices: ModelsSettings.Choices) async throws -> ModelsSettings {
    saves.append(choices)
    if let gate = heldSave {
      heldSave = nil
      saveEntered.continuation.yield(())
      for await _ in gate { break }
    }
    if failSave { throw ConnectionFailure.invalid("Choose a supported thinking level in Settings.")
    }
    self.choices = choices
    problem = nil
    return state()
  }
  func saveKey(_ key: String) throws -> ModelsSettings {
    keySaves += 1
    if failKey { throw ConnectionFailure.unavailable("Key could not be saved. Try again.") }
    mistralAvailable = true
    return state()
  }
  func removeKey() -> ModelsSettings {
    removals += 1
    mistralAvailable = false
    return state()
  }
  nonisolated var transport: ModelsSettingsTransport {
    .init(
      load: { await self.state() }, save: { try await self.save($0) },
      saveKey: { try await self.saveKey($0) }, removeKey: { await self.removeKey() }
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

  @Test func claudeCodeUsesBackendInstallationStatusAndCLIBilling() async {
    let backend = ModelsBackend()
    let model = ModelsSettingsModel(transport: backend.transport)
    await model.load()
    await model.choose("claude-code/sonnet", for: .tutor)
    #expect(model.selection(.tutor)?.thinking == "medium")
    #expect(model.thinkingLevels(for: .tutor) == ["low", "medium", "high", "xhigh", "max"])
    #expect(model.billing(for: .tutor) == ModelsSettingsCopy.cliBilling)
    for status in [
      "Version 2.1.322. Sign-in is not checked.",
      "Version 2.1.258; requires 2.1.259 or later.",
      "Claude Code CLI not found.",
      "Claude Code version could not be checked."
    ] {
      await backend.configureClaude(available: status.hasPrefix("Version 2.1.322"), status: status)
      await model.load()
      #expect(model.claudeCodeStatus == status)
    }
    #expect(model
      .warning(for: .tutor) ==
      "Claude Code is unavailable. Check its installation in Terminal, or choose another model.")
    #expect(model.groups(for: .tutor, showAll: false).first { $0.id == "claude-code" }?
      .title == "Claude Code — check installation below")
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

  @Test func shortlistAllSelectedAndUnavailableProviderGroupsStayHonest() async {
    let backend = ModelsBackend()
    let model = ModelsSettingsModel(transport: backend.transport)
    await model.load()
    #expect(model.groups(for: .tutor, showAll: false).flatMap(\.models).map(\.key) == [
      "openai/tutor",
      "mistral/image",
      "claude-code/sonnet"
    ])
    #expect(model.groups(for: .tutor, showAll: true).flatMap(\.models).count == 6)
    #expect(model.groups(for: .reading, showAll: true).flatMap(\.models).allSatisfy { $0.image })
    await model.choose("openai/other", for: .tutor)
    #expect(model.groups(for: .tutor, showAll: false).flatMap(\.models)
      .contains { $0.key == "openai/other" })
    await model.choose("mistral/text", for: .checker)
    await model.removeKey()
    let group = model.groups(for: .checker, showAll: false).first { $0.id == "mistral" }
    #expect(group?.provider.available == false)
    #expect(group?.title == "Mistral — add an API key below")
    #expect(group?.models.contains { $0.id == "text" } == true)
    #expect(model.selection(.checker)?.id == "text", "Removing auth never switches models")
    #expect(model
      .warning(for: .checker) == "Mistral has no API key. Add one below, or choose another model.")
    #expect(model.warning(for: .reading) == nil, "Inherited tasks warn only on Tutor")
  }

  @Test func modelChangePreservesSupportedThinkingOtherwiseUsesCatalogDefault() async {
    let backend = ModelsBackend()
    let model = ModelsSettingsModel(transport: backend.transport)
    await model.load()
    await model.think("off", for: .tutor)
    await model.choose("mistral/image", for: .tutor)
    #expect(model.selection(.tutor)?.thinking == "off")
    await model.think("high", for: .tutor)
    await model.choose("openai/other", for: .tutor)
    #expect(model.selection(.tutor)?.thinking == "high")
    #expect(model.thinkingLevels(for: .tutor) == ["off", "medium", "high"])
    await model.choose("openai/tutor", for: .tutor)
    #expect(model.selection(.tutor)?.thinking == "medium")
    #expect(ModelsSettingsCopy.thinkingLabel("medium", isDefault: true) == "Medium (default)")
    #expect(ModelsSettingsCopy.thinkingLabel("xhigh", isDefault: false) == "Extra high")
  }

  @Test func billingUsesPlanOrCatalogRatesAndOmitsInheritedUnknownOrZeroPrices() async {
    let backend = ModelsBackend()
    let model = ModelsSettingsModel(transport: backend.transport)
    await model.load()
    #expect(model.billing(for: .tutor) == "Uses your ChatGPT plan.")
    #expect(model.billing(for: .checker) == nil)
    await model.choose("mistral/image", for: .checker)
    #expect(model.billing(for: .checker, locale: Locale(identifier: "en_US")) ==
      "Billed by Mistral per use: $1.50 per million tokens in, $7.50 out.")
    await model.choose("mistral/text", for: .checker)
    #expect(model.billing(for: .checker) == nil)
    #expect(model.groups(for: .tutor, showAll: true).last?.provider.billing == nil)
  }

  @Test func failedKeySaveIsNotSuccessAndRemovalImmediatelyWarnsExplicitTasks() async {
    let backend = ModelsBackend()
    await backend.configure(mistralAvailable: false, failKey: true)
    let model = ModelsSettingsModel(transport: backend.transport)
    await model.load()
    #expect(model.mistralKeySaved == false)
    #expect(await model.saveKey("synthetic-key") == false)
    #expect(model.keyError == "Key could not be saved. Try again.")
    #expect(model.mistralKeySaved == false)
    await backend.configure()
    #expect(await model.saveKey("synthetic-key"))
    #expect(model.keyError == nil)
    await model.choose("mistral/image", for: .tutor)
    await model.removeKey()
    #expect(model.mistralKeySaved == false)
    #expect(model.warning(for: .tutor) != nil)
    #expect(model.warning(for: .checker) == nil)
    #expect(model.warning(for: .reading) == nil)
  }

  @Test(.timeLimit(.minutes(1)))
  func independentSectionsQueueAndRebaseWholeChoiceSavesWithoutLostUpdates() async throws {
    let backend = ModelsBackend()
    let model = ModelsSettingsModel(transport: backend.transport)
    await model.load()
    let release = AsyncStream<Void>.makeStream()
    await backend.holdSave(release.stream)
    let tutor = Task { await model.choose("mistral/image", for: .tutor) }
    await backend.reachedSave()
    #expect(model.saving == [.tutor])
    let checker = Task { await model.choose("mistral/text", for: .checker) }
    // The first operation is deliberately suspended; await the second entering its queue.
    while !model.saving.contains(.checker) { try Task.checkCancellation(); await Task.yield() }
    #expect(model.saving == [.tutor, .checker])
    #expect(model.errors.isEmpty)
    #expect(model.settings?.choices.tutor.provider == "openai", "No optimistic replacement")
    release.continuation.yield(())
    await tutor.value
    await checker.value
    #expect(model.settings?.choices.tutor.provider == "mistral")
    #expect(model.settings?.choices.checker?.id == "text")
    #expect(await backend.saves.last?.tutor.provider == "mistral", "Second PUT rebases on first")
    #expect(model.saving.isEmpty)
  }

  @Test func malformedSettingsResetUsesBackendDefaultsNotCurrentRepairEdits() async {
    let backend = ModelsBackend()
    let model = ModelsSettingsModel(transport: backend.transport)
    await model.load()
    await model.choose("mistral/image", for: .tutor)
    await backend.configure(problem: "Model settings cannot be read reliably.")
    await model.load()
    #expect(model.settings?.problem != nil)
    await model.resetToDefaults()
    #expect(model.settings?.choices.tutor.provider == "openai")
    #expect(model.settings?.choices.checker == nil)
    #expect(model.settings?.problem == nil)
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
