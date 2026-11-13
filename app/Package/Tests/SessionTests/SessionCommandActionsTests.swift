import Connection
import Foundation
import Observation
import Synchronization
import Testing

@testable import Session

@MainActor
struct SessionCommandActionsTests {
  private let id = SessionID(String(repeating: "a", count: 32))

  @Test func enablementPublishesANewSnapshotWhenTheSessionChangesWithoutFocusMoving() async throws {
    let actions = SessionActions()
    let model = SessionModel(transport: transport())
    defer { model.close() }
    try await model.open(id)
    let changes = Mutex(0)
    let initial = withObservationTracking {
      SessionCommandActions(model: model, actions: actions)
    } onChange: { changes.withLock { $0 += 1 } }
    #expect(initial.canStop == false)
    #expect(initial.canContinueStoppedReply == false)
    let turn = TurnID("running")
    model.apply(.started(turn))
    #expect(changes.withLock { $0 } == 1)
    let running = withObservationTracking {
      SessionCommandActions(model: model, actions: actions)
    } onChange: { changes.withLock { $0 += 1 } }
    #expect(running.canStop)
    #expect(running.canContinueStoppedReply == false)
    model.apply(.ended(revision: 0, continuation: turn, recovery: .aborted(turn)))
    #expect(changes.withLock { $0 } == 2)
    let stopped = SessionCommandActions(model: model, actions: actions)
    #expect(stopped.canStop == false)
    #expect(stopped.canContinueStoppedReply)
    #expect(running.canStop, "Published values are snapshots, not a mutable model reference")
    #expect(initial.canContinueStoppedReply == false)
  }

  @Test(.timeLimit(.minutes(1)), arguments: [false, true], [false, true])
  func menuActionsShareTheViewTaskAndCancelOnDisappearanceOrReplacement(
    continuing: Bool, replacing: Bool
  ) async throws {
    let entered = AsyncStream<Void>.makeStream()
    let cancelled = AsyncStream<Void>.makeStream()
    let release = AsyncStream<Void>.makeStream()
    defer {
      entered.continuation.finish()
      cancelled.continuation.finish()
      release.continuation.finish()
    }
    let suspend: @Sendable () async throws -> Void = {
      try await withTaskCancellationHandler {
        entered.continuation.yield(())
        for await _ in release.stream { break }
        // Deliberately throw a non-cancellation failure after cancellation.
        throw ConnectionFailure.unavailable("Late transport failure")
      } onCancel: {
        cancelled.continuation.yield(())
      }
    }
    var transport = transport()
    transport.abort = { _ in try await suspend() }
    transport.submit = { _, _, action in
      #expect(action == .continueInterrupted)
      try await suspend()
      throw ConnectionFailure.invalidResponse
    }
    let model = SessionModel(transport: transport)
    defer { model.close() }
    try await model.open(id)
    let turn = TurnID("reply")
    if continuing {
      model.apply(.ended(revision: 0, continuation: turn, recovery: .aborted(turn)))
    } else {
      model.apply(.started(turn))
    }
    let actions = SessionActions()
    let commands = SessionCommandActions(model: model, actions: actions)
    if continuing { commands.continueStoppedReply() } else { commands.stop() }
    let menuTask = try #require(actions.task, "The view owns the menu task")
    for await _ in entered.stream { break }
    if replacing {
      actions.run(model: model) {}
    } else {
      actions.cancel() // The same teardown used when SessionView disappears.
      model.close()
    }
    for await _ in cancelled.stream { break }
    await menuTask.value
    #expect(menuTask.isCancelled)
    #expect(model.error == nil, "A cancelled menu action must not set a late UI error")
    actions.cancel()
  }

  @Test(.timeLimit(.minutes(1)), arguments: [false, true])
  func reconnectSharesSessionActionCancellation(replacing: Bool) async throws {
    let count = WatchCounter()
    let entered = AsyncStream<Void>.makeStream()
    let cancelled = AsyncStream<Void>.makeStream()
    let release = AsyncStream<Void>.makeStream()
    defer {
      entered.continuation.finish()
      cancelled.continuation.finish()
      release.continuation.finish()
    }
    var transport = transport()
    let firstWatch = transport.watch
    transport.watch = { session in
      if await count.increment() == 1 { return try await firstWatch(session) }
      try await withTaskCancellationHandler {
        entered.continuation.yield(())
        for await _ in release.stream { break }
        throw ConnectionFailure.unavailable("Late reconnect failure")
      } onCancel: {
        cancelled.continuation.yield(())
      }
      throw ConnectionFailure.invalidResponse
    }
    let model = SessionModel(transport: transport)
    defer { model.close() }
    try await model.open(id)
    let actions = SessionActions()
    actions.reconnect(model: model)
    let reconnect = try #require(actions.task)
    for await _ in entered.stream { break }
    if replacing { actions.run(model: model) {} }
    else { actions.cancel(); model.close() }
    for await _ in cancelled.stream { break }
    await reconnect.value
    #expect(reconnect.isCancelled)
    #expect(model.error == nil, "A cancelled reconnect must not publish a late error")
    actions.cancel()
  }

  private func transport() -> SessionTransport {
    .init(watch: { session in
      let feed = AsyncThrowingStream<SessionUpdate, any Error>.makeStream()
      feed.continuation.yield(.restored(.init(
        id: session, revision: 0, history: [], phase: .probe, continuation: nil
      )))
      feed.continuation.yield(.ended(revision: 0, continuation: nil))
      return feed.stream
    }, submit: { _, _, _ in throw ConnectionFailure.invalidResponse }, abort: { _ in })
  }
}
