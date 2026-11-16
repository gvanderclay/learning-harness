import SwiftUI

struct ModelsProvidersSection: View {
  @Bindable var model: ModelsSettingsModel
  let delayLoading: @MainActor (Duration) async throws -> Void
  @State private var key = ""
  @State private var savingShown = false

  var body: some View {
    let saving = model.keyBusy
    Section {
      LabeledContent(ModelsSettingsCopy.chatGPT) {
        Text(model.chatGPTSignedIn ? ModelsSettingsCopy.signedIn : ModelsSettingsCopy.signedOut)
          .foregroundStyle(.secondary)
      }
      if !model.chatGPTSignedIn {
        Text(ModelsSettingsCopy.signInHelp).font(.caption).foregroundStyle(.secondary)
      }
      LabeledContent(ModelsSettingsCopy.mistral) {
        HStack {
          if model.mistralKeySaved {
            Text(ModelsSettingsCopy.keySaved).foregroundStyle(.secondary)
            Button(ModelsSettingsCopy.remove) { Task { await model.removeKey() } }
          } else {
            SecureField(ModelsSettingsCopy.mistralAPIKey, text: $key,
                        prompt: Text(ModelsSettingsCopy.apiKeyPrompt))
              .labelsHidden()
              .textContentType(.password)
              .onSubmit(saveKey)
            Button(ModelsSettingsCopy.save, action: saveKey)
              .disabled(key.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
          }
        }
        .disabled(model.keyBusy || model.loading)
      }
      if let status = model.claudeCodeStatus {
        LabeledContent(ModelsSettingsCopy.claudeCode) {
          Text(status).foregroundStyle(.secondary)
        }
        Text(ModelsSettingsCopy.claudeCodeHelp).font(.caption).foregroundStyle(.secondary)
      }
      if let error = model.keyError {
        Label(error, systemImage: "exclamationmark.triangle").foregroundStyle(.red)
      }
      if savingShown && model.keyBusy {
        ProgressView(ModelsSettingsCopy.saving).controlSize(.small)
      }
    } header: {
      Text(ModelsSettingsCopy.providers)
    } footer: {
      VStack(alignment: .leading) {
        Text(ModelsSettingsCopy.keyDetail)
        Link(ModelsSettingsCopy.getKey, destination: ModelsSettingsCopy.keyURL)
      }
    }
    .task(id: saving) {
      savingShown = false
      guard saving else { return }
      try? await delayLoading(.milliseconds(500))
      if !Task.isCancelled { savingShown = true }
    }
    .onDisappear { key = "" }
  }

  private func saveKey() {
    let submitted = key
    Task {
      if await model.saveKey(submitted), key == submitted { key = "" }
    }
  }
}
