import SwiftUI

/// A view publishes new enablement values whenever its observed session state changes.
/// Closures dispatch through that view's task owner rather than starting independent tasks.
@MainActor
public struct SessionCommandActions {
  public let canStop: Bool
  public let canContinueStoppedReply: Bool
  public let stop: @MainActor () -> Void
  public let continueStoppedReply: @MainActor () -> Void

  init(model: SessionModel, actions: SessionActions) {
    canStop = model.isRunning
    canContinueStoppedReply = model.canContinueStoppedReply
    stop = { actions.run(model: model) { try await model.abort() } }
    continueStoppedReply = { actions.run(model: model) { try await model.continueInterrupted() } }
  }
}

private struct SessionCommandActionsKey: FocusedValueKey {
  typealias Value = SessionCommandActions
}

extension FocusedValues {
  public var learningSessionCommands: SessionCommandActions? {
    get { self[SessionCommandActionsKey.self] }
    set { self[SessionCommandActionsKey.self] = newValue }
  }
}
