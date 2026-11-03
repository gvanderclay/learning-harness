import Connection
import Session
import SwiftUI

@main
struct LearningHarnessApp: App {
  var body: some Scene {
    WindowGroup {
      SessionWindow()
    }
    .defaultSize(width: 900, height: 800)
  }
}
