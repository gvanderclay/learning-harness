import Session
import SwiftUI

/// The ⌘, Settings window.
struct SettingsWindow: View {
  let model: AllowedFoldersModel?

  var body: some View {
    if let model {
      AllowedFoldersView(model: model)
    } else {
      ContentUnavailableView(
        "Settings unavailable", systemImage: "gearshape",
        description: Text("Launch with just app or just app-live to connect to the local backend.")
      )
      .frame(width: 420, height: 240)
    }
  }
}
