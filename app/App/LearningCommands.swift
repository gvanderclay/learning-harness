import Session
import SwiftUI

struct LearningCommands: Commands {
  @Environment(\.openWindow) private var openWindow
  @FocusedValue(\.learningSessionCommands) private var session

  var body: some Commands {
    CommandGroup(replacing: .newItem) {
      Button("New Learning") { openWindow(id: "learning") }
        .keyboardShortcut("n")
    }
    CommandMenu("Learning") {
      Button("Stop") { session?.stop() }
        .keyboardShortcut(".")
        .disabled(session?.canStop != true)
      Button("Continue Stopped Reply") { session?.continueStoppedReply() }
        .disabled(session?.canContinueStoppedReply != true)
    }
    CommandGroup(replacing: .help) {
      Button("How the tutor works") { openWindow(id: "tutor-help") }
    }
  }

}
