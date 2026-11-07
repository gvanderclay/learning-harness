import Connection
import Session
import SwiftUI

@main
struct LearningHarnessApp: App {
  /// The ⌘, Settings window's model, connected to the same launched backend as each session
  /// window. Absent when the app was not launched with a backend.
  @State private var allowedFolders = BackendAddress(
    environment: ProcessInfo.processInfo.environment
  ).map { AllowedFoldersModel(connection: BackendConnection(address: $0)) }

  var body: some Scene {
    WindowGroup {
      SessionWindow()
    }
    .defaultSize(width: 900, height: 800)
    .windowToolbarStyle(.unifiedCompact)
    Settings {
      SettingsWindow(model: allowedFolders)
    }
  }
}
