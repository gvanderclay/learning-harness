import Session
import ShortcutKit
import SwiftUI

/// The native Settings window. Shortcuts are local, independent of the backend.
struct SettingsWindow: View {
  let model: AllowedFoldersModel?
  let pdfModel: PdfModelModel?
  let models: ModelsSettingsModel?
  let shortcuts: ShortcutStore

  var body: some View {
    TabView {
      if let models {
        Tab(ModelsSettingsCopy.models, systemImage: "cpu") {
          ModelsSettingsView(model: models)
        }
      }
      if let model {
        Tab(ModelsSettingsCopy.files, systemImage: "folder") {
          AllowedFoldersView(model: model, pdfModel: pdfModel)
        }
      }
      Tab("Shortcuts", systemImage: "keyboard") {
        ShortcutsSettingsView(store: shortcuts)
      }
    }
    .frame(minWidth: 420, idealWidth: 520, maxWidth: 520)
  }
}
