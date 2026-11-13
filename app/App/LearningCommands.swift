import Session
import SwiftUI

struct LearningCommands: Commands {
  @Environment(\.openWindow) private var openWindow
  @FocusedValue(\.learningSessionCommands) private var session
  @FocusedValue(\.reloadSavedLearning) private var reload

  var body: some Commands {
    CommandGroup(replacing: .newItem) {
      Button("New Learning") { openWindow(id: "learning") }
        .keyboardShortcut("n")
    }
    CommandMenu("Learning") {
      Button("Reload Saved Learning") { reload?.perform() }
        .keyboardShortcut("r")
        .disabled(reload?.enabled != true)
      Divider()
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

struct ReloadSavedLearningAction {
  let enabled: Bool
  let perform: @MainActor () -> Void
}

private struct ReloadSavedLearningKey: FocusedValueKey {
  typealias Value = ReloadSavedLearningAction
}

extension FocusedValues {
  var reloadSavedLearning: ReloadSavedLearningAction? {
    get { self[ReloadSavedLearningKey.self] }
    set { self[ReloadSavedLearningKey.self] = newValue }
  }
}
