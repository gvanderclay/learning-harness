import Foundation
import SpikeKit
import SwiftUI

@main
struct SpikeApp: App {
  @State private var model: ChatModel? = makeModel()

  var body: some Scene {
    WindowGroup("learning-harness spike") {
      if let model {
        ChatView(model: model)
      } else {
        Text("Set LH_TOKEN (and optionally LH_BASE_URL); launch with `just spike-app`.")
          .padding()
      }
    }
  }
}

/// LH_AUTOSEND sends one message on connect and logs each decoded event to stdout;
/// LH_QUIT_AFTER_REPLY quits a few seconds after the reply ends. Both are for smoke runs.
@MainActor
private func makeModel() -> ChatModel? {
  let environment = ProcessInfo.processInfo.environment
  guard let config = BackendConfig.fromEnvironment(environment) else { return nil }
  let model = ChatModel(client: config.makeClient())
  if let message = environment["LH_AUTOSEND"] {
    model.autosend = message
    let start = Date()
    let quit = environment["LH_QUIT_AFTER_REPLY"] != nil
    model.onEvent = { event in
      let ms = Int(Date().timeIntervalSince(start) * 1000)
      print("[app +\(ms)ms] \(event)")
      if quit, case .agent_end = event {
        Task {
          try? await Task.sleep(for: .seconds(3))
          NSApplication.shared.terminate(nil)
        }
      }
    }
  }
  return model
}
