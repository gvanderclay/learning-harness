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

  @State private var pdfModel = BackendAddress(environment: ProcessInfo.processInfo.environment)
    .map { PdfModelModel(connection: BackendConnection(address: $0)) }

  @State private var models = BackendAddress(environment: ProcessInfo.processInfo.environment)
    .map { ModelsSettingsModel(connection: BackendConnection(address: $0)) }

  var body: some Scene {
    WindowGroup("Learning Harness", id: "learning") {
      SessionWindow()
    }
    // The 980 pt reading column plus its two 28 pt gutters. Narrow windows still shrink it.
    .defaultSize(width: 1036, height: 800)
    .windowToolbarStyle(.unifiedCompact)
    .commands {
      // View › Show/Hide Sidebar, ⌃⌘S.
      SidebarCommands()
      LearningCommands()
    }
    Window("How the tutor works", id: "tutor-help") {
      TutorHelpView()
    }
    .windowResizability(.contentSize)
    .restorationBehavior(.disabled)
    .defaultLaunchBehavior(.suppressed)
    Settings {
      SettingsWindow(model: allowedFolders, pdfModel: pdfModel, models: models)
    }
  }
}
