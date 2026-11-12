import Foundation

/// One task owner for a session view's buttons and menu actions.
@MainActor
final class SessionActions {
  private(set) var task: Task<Void, Never>?

  isolated deinit { task?.cancel() }

  func cancel() {
    task?.cancel()
    task = nil
  }

  func reconnect(model: SessionModel) {
    run(model: model) {
      if let id = model.sessionID { try await model.open(id) }
    }
  }

  func run(model: SessionModel, _ action: @escaping @MainActor () async throws -> Void) {
    cancel()
    let session = model.sessionID
    task = Task {
      guard !Task.isCancelled, model.sessionID == session else { return }
      do {
        try await action()
      } catch is CancellationError {
      } catch {
        guard !Task.isCancelled, model.sessionID == session else { return }
        if model.error == nil {
          model.error = "The action could not finish. Reconnect to check saved state."
        }
      }
    }
  }
}
