import Connection
import Foundation

extension ModelsSettingsModel {
  struct ModelGroup: Identifiable {
    let provider: ModelsSettings.Provider
    let models: [ModelsSettings.CatalogModel]
    var id: String { provider.id }
    var title: String {
      provider.available ? provider.name : ModelsSettingsCopy.unavailableHeader(provider.id) }
  }

  func groups(for task: TaskKind, showAll: Bool) -> [ModelGroup] {
    guard let settings else { return [] }
    let selected = selection(task)?.key
    return settings.providers.map { provider in
      ModelGroup(provider: provider, models: settings.models.filter {
        $0.provider == provider.id && (task != .reading || $0.image)
          && (showAll || $0.recommended || $0.key == selected)
      })
    }
  }

  func catalogModel(for task: TaskKind) -> ModelsSettings.CatalogModel? {
    guard let key = effective(task)?.key else { return nil }
    return settings?.models.first { $0.key == key }
  }
  func thinkingLevels(for task: TaskKind) -> [String] {
    guard let model = catalogModel(for: task) else { return [] }
    return ["off", "minimal", "low", "medium", "high", "xhigh", "max"]
      .filter { model.thinking.contains($0) }
  }
  func warning(for task: TaskKind) -> String? {
    guard let selection = selection(task),
          settings?.providers.first(where: { $0.id == selection.provider })?.available == false
    else { return nil }
    return ModelsSettingsCopy.unavailableWarning(selection.provider)
  }
  func billing(for task: TaskKind, locale: Locale = .current) -> String? {
    guard let selected = selection(task),
          let provider = settings?.providers.first(where: { $0.id == selected.provider })
    else { return nil }
    switch provider.billing {
    case .cli: return ModelsSettingsCopy.cliBilling
    case .plan: return ModelsSettingsCopy.planBilling
    case .perUse:
      guard let price = catalogModel(for: task)?.price,
            price.input.isFinite, price.output.isFinite, price.input > 0,
            price.output > 0 else { return nil }
      return ModelsSettingsCopy.perUseBilling(
        input: price.input,
        output: price.output,
        locale: locale
      )
    case nil: return nil
    }
  }
  var claudeCodeStatus: String? {
    guard let provider = settings?.providers.first(where: { $0.id == "claude-code" })
    else { return nil }
    return provider.reason ?? ModelsSettingsCopy.claudeCodeUnchecked
  }
  var mistralKeySaved: Bool {
    settings?.providers.first(where: { $0.id == "mistral" })?.available == true }
  var chatGPTSignedIn: Bool {
    settings?.providers.first(where: { $0.id == "openai" })?.available == true }
}
