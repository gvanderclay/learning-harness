import Connection
import SwiftUI

struct ModelsTaskSection: View {
  @Bindable var model: ModelsSettingsModel
  let task: ModelsSettingsModel.TaskKind
  let showAll: Bool
  let delayLoading: @MainActor (Duration) async throws -> Void
  @State private var savingShown = false

  var body: some View {
    let saving = model.saving.contains(task)
    Section {
      Picker(ModelsSettingsCopy.model, selection: Binding(
        get: { model.selection(task)?.key ?? "" },
        set: { key in Task { await model.choose(key, for: task) } }
      )) {
        if task != .tutor {
          Text(ModelsSettingsCopy.sameAsTutor).tag("")
          Divider()
        }
        ForEach(model.groups(for: task, showAll: showAll)) { group in
          Section(group.title) {
            ForEach(group.models, id: \.key) { entry in
              Text(entry.name).tag(entry.key).selectionDisabled(!group.provider.available)
            }
          }
        }
      }
      .accessibilityLabel(ModelsSettingsCopy.modelLabel(task))
      .disabled(model.saving.contains(task) || model.resetting)
      Picker(ModelsSettingsCopy.thinking, selection: Binding(
        get: { model.selection(task)?.thinking ?? "" },
        set: { level in Task { await model.think(level, for: task) } }
      )) {
        if model.selection(task) == nil {
          Text(ModelsSettingsCopy.sameAsTutor).tag("")
        } else {
          ForEach(model.thinkingLevels(for: task), id: \.self) { level in
            Text(ModelsSettingsCopy.thinkingLabel(
              level, isDefault: level == model.catalogModel(for: task)?.defaultThinking
            )).tag(level)
          }
        }
      }
      .accessibilityLabel(ModelsSettingsCopy.thinkingControlLabel(task))
      .disabled(model.selection(task) == nil || model.thinkingLevels(for: task).count < 2
        || model.saving.contains(task) || model.resetting)
      if let warning = model.warning(for: task) {
        Label(warning, systemImage: "exclamationmark.triangle").foregroundStyle(.red)
      }
      if let error = model.errors[task] {
        Label(error, systemImage: "exclamationmark.triangle").foregroundStyle(.red)
      }
      if savingShown && model.saving.contains(task) {
        ProgressView(ModelsSettingsCopy.saving).controlSize(.small)
      }
    } header: {
      Text(task.title)
    } footer: {
      VStack(alignment: .leading) {
        Text(task.detail)
        if let billing = model.billing(for: task) { Text(billing) }
      }
    }
    .task(id: saving) {
      savingShown = false
      guard saving else { return }
      try? await delayLoading(.milliseconds(500))
      if !Task.isCancelled { savingShown = true }
    }
  }
}
