import SwiftUI

@main
struct LearningHarnessApp: App {
  var body: some Scene {
    WindowGroup {
      SessionWindow()
    }
    .defaultSize(width: 900, height: 800)
    .windowToolbarStyle(.unifiedCompact)
  }
}
