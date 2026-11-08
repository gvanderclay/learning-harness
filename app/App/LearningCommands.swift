import Session
import SwiftUI

struct LearningCommands: Commands {
  @Environment(\.openWindow) private var openWindow
  @FocusedValue(\.learningSession) private var session

  var body: some Commands {
    CommandGroup(replacing: .newItem) {
      Button("New Learning") { openWindow(id: "learning") }
        .keyboardShortcut("n")
    }
    CommandMenu("Learning") {
      Button("Stop") { run { try await $0.abort() } }
        .keyboardShortcut(".")
        .disabled(session?.isRunning != true)
      Button("Continue Stopped Reply") { run { try await $0.continueInterrupted() } }
        .disabled(session?.canContinueStoppedReply != true)
    }
    CommandGroup(replacing: .help) {
      Button("How the tutor works") { openWindow(id: "tutor-help") }
    }
  }

  private func run(_ action: @escaping @MainActor (SessionModel) async throws -> Void) {
    guard let session else { return }
    let id = session.sessionID
    Task { @MainActor in
      guard session.sessionID == id else { return }
      do {
        try await action(session)
      } catch is CancellationError {
      } catch {
        guard session.sessionID == id, session.error == nil else { return }
        session.error = "The action could not finish. Reconnect to check saved state."
      }
    }
  }
}
