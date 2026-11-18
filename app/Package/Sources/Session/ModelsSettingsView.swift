import Connection
import SwiftUI

/// Settings › Models. Only confirmed backend state is displayed.
public struct ModelsSettingsView: View {
  @Bindable private var model: ModelsSettingsModel
  @AppStorage("models.showAll") private var showAll = false
  @State private var loadingShown = false
  private let delayLoading: @MainActor (Duration) async throws -> Void

  public init(model: ModelsSettingsModel) {
    self.init(model: model, delayLoading: { try await Task.sleep(for: $0) })
  }
  init(
    model: ModelsSettingsModel,
    delayLoading: @escaping @MainActor (Duration) async throws -> Void
  ) {
    self.model = model
    self.delayLoading = delayLoading
  }

  public var body: some View {
    let loading = model.loading
    Form {
      if let settings = model.settings {
        if let problem = settings.problem {
          Section {
            Label(problem, systemImage: "exclamationmark.triangle").foregroundStyle(.red)
            if let error = model.resetError {
              Label(error, systemImage: "exclamationmark.triangle").foregroundStyle(.red)
            }
            Button(ModelsSettingsCopy.reset) { Task { await model.resetToDefaults() } }
              .disabled(model.resetting)
          }
        }
        ForEach(ModelsSettingsModel.TaskKind.allCases) { task in
          ModelsTaskSection(model: model, task: task, showAll: showAll, delayLoading: delayLoading)
        }
        Section {
          Toggle(ModelsSettingsCopy.showAll, isOn: $showAll)
            .accessibilityLabel(ModelsSettingsCopy.showAll)
          HStack {
            Button(ModelsSettingsCopy.refreshModels) {
              Task { await model.refreshCatalog(force: true) }
            }
            .disabled(model.refreshing)
            if model.refreshing {
              ProgressView(ModelsSettingsCopy.refreshingModels).controlSize(.small)
            }
          }
        } footer: {
          VStack(alignment: .leading, spacing: 4) {
            Text(ModelsSettingsCopy.showAllDetail)
            if let status = model.refreshStatus, !model.refreshing {
              if status.warning {
                Label(status.message, systemImage: "exclamationmark.triangle")
              } else {
                Text(status.message)
              }
            }
          }
        }
        ModelsProvidersSection(model: model, delayLoading: delayLoading)
      }
      if let error = model.loadError {
        Section {
          Label(error, systemImage: "exclamationmark.triangle").foregroundStyle(.red)
          Button(ModelsSettingsCopy.tryAgain) { Task { await model.open() } }
            .disabled(model.loading)
        }
      }
      if loadingShown && model.loading {
        ProgressView(ModelsSettingsCopy.loading).controlSize(.small)
      }
    }
    .formStyle(.grouped)
    .frame(minWidth: 420, idealWidth: 520, maxWidth: 520)
    .frame(height: 620)
    .task { await model.open() }
    .task(id: loading) {
      loadingShown = false
      guard loading else { return }
      try? await delayLoading(.milliseconds(500))
      if !Task.isCancelled { loadingShown = true }
    }
  }
}
