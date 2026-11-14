import Connection
import Testing
@testable import Session

@MainActor
struct ModelSettingsFailureTests {
  @Test(arguments: [
    "Mistral credentials are unavailable. Open Models in Settings and save a Mistral API key, then retry the reply.",
    "ChatGPT credentials are unavailable. Open Models in Settings and run just login, then retry the reply.",
    "Model settings cannot be read reliably. Open Models in Settings and save valid choices before trying again."
  ])
  func safeSettingsFailureSurvivesTurnEndWithoutChangingRecovery(message: String) async throws {
    let backend = RecoveryBackend()
    let model = SessionModel(transport: backend.transport)
    defer { model.close() }
    try await model.open(SessionID(String(repeating: "a", count: 32)))
    model.apply(.started(TurnID("failed-model")))
    model.apply(.failed(message: message))
    #expect(model.error == message)
    model.apply(.ended(revision: 1, continuation: nil, recovery: .failed(TurnID("failed-model"))))
    #expect(model.error == message)
    #expect(model.canRetryReply)
    #expect(model.canContinue == false)
    #expect(await backend.posts.isEmpty)
    model.apply(.started(TurnID("retry-model")))
    model.apply(.failed(message: "raw provider token: private-value"))
    #expect(model.error == "The tutor could not finish the reply. Your saved input is kept.")
    model.apply(.ended(revision: 2, continuation: nil, recovery: .failed(TurnID("retry-model"))))
    #expect(model.error == "The tutor could not finish the reply. Your saved input is kept.")
  }

  @Test(arguments: [
    "raw private key",
    "Mistral credentials are unavailable. Open Models in Settings private-value",
    "Model settings cannot be read reliably. private-value"
  ])
  func arbitraryFailureDetailsNeverReachPresentation(message: String) {
    let model = SessionModel(transport: RecoveryBackend().transport)
    model.apply(.failed(message: message))
    #expect(model.error == "The tutor could not finish the reply. Your saved input is kept.")
  }
}
