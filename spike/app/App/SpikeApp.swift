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

/// Smoke-run hooks, all optional:
/// - LH_SESSION_ID picks the session (default: a new id per launch).
/// - LH_AUTOSEND sends one message on connect and logs each decoded event to stdout.
/// - LH_AUTOANSWER answers each quiz card: "first" picks the first option shown
///   (confidence 70, thinking "smoke run"); "dontknow" picks "I don't know".
/// - LH_QUIT_AFTER_REPLY quits a few seconds after a turn that did not end on a question.
@MainActor
private func makeModel() -> ChatModel? {
  let environment = ProcessInfo.processInfo.environment
  guard let config = BackendConfig.fromEnvironment(environment) else { return nil }
  let sessionId =
    environment["LH_SESSION_ID"] ?? "spike-\(Int(Date().timeIntervalSince1970))"
  let model = ChatModel(client: config.makeClient(), sessionId: sessionId)
  let start = Date()
  let log = { (line: String) in
    let ms = Int(Date().timeIntervalSince(start) * 1000)
    print("[app +\(ms)ms] \(line)")
  }
  if let message = environment["LH_AUTOSEND"] {
    model.autosend = message
    let quit = environment["LH_QUIT_AFTER_REPLY"] != nil
    model.onEvent = { [weak model] event in
      log("\(event)")
      if quit, case .agent_end = event, model?.lastTurnAskedQuestion == false {
        Task {
          try? await Task.sleep(for: .seconds(3))
          NSApplication.shared.terminate(nil)
        }
      }
    }
  }
  if let mode = environment["LH_AUTOANSWER"] {
    model.onQuestion = { [weak model] card in
      log("card \(card.id): \(card.isPrediction ? "predict" : "check"), revealed \(card.revealed)")
      card.revealed = true
      if mode == "dontknow" {
        card.chooseDontKnow()
      } else if let first = card.question.options.first {
        card.toggle(first.value)
        card.confidenceIndex = 3
      }
      card.thinking = "smoke run"
      Task {
        await model?.submit(card)
        log(
          "answered \(card.id): request \(card.request), result \(String(describing: card.result)), error \(card.error ?? "none")"
        )
      }
    }
  }
  return model
}
