import Session
import SwiftUI

/// The ⌘, Settings window.
struct SettingsWindow: View {
  let model: AllowedFoldersModel?
  let pdfModel: PdfModelModel?
  let models: ModelsSettingsModel?

  var body: some View {
    if let model {
      TabView {
        if let models {
          ModelsSettingsView(model: models)
            .tabItem { Label(ModelsSettingsCopy.models, systemImage: "cpu") }
        }
        AllowedFoldersView(model: model, pdfModel: pdfModel)
          .tabItem { Label(ModelsSettingsCopy.files, systemImage: "folder") }
      }
      .frame(minWidth: 420, idealWidth: 520, maxWidth: 520)
      .fixedSize(horizontal: false, vertical: true)
    } else {
      ContentUnavailableView(
        "Settings unavailable", systemImage: "gearshape",
        description: Text("Launch with just app or just app-live to connect to the local backend.")
      )
      .frame(width: 420, height: 240)
    }
  }
}
