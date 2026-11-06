import Connection
import Foundation
import Testing

@testable import Session

@MainActor
struct SessionCancellationTests {
  let id = SessionID(String(repeating: "a", count: 32))

  @Test(.timeLimit(.minutes(1)))
  func closeCancelsAnOpeningStreamBeforeItsSnapshot() async throws {
    let feed = AsyncThrowingStream<SessionUpdate, any Error>.makeStream()
    let watched = AsyncStream<Void>.makeStream()
    let terminated = AsyncStream<Void>.makeStream()
    feed.continuation.onTermination = { _ in
      terminated.continuation.yield(())
      terminated.continuation.finish()
    }
    let transport = SessionTransport(
      watch: { _ in
        watched.continuation.yield(())
        return feed.stream
      },
      submit: { _, command, _ in Acceptance(command: command, revision: 0) }, abort: { _ in }
    )
    let model = SessionModel(transport: transport)
    let opening = Task { try await model.open(id) }
    for await _ in watched.stream { break }
    model.close()
    await #expect(throws: CancellationError.self) { try await opening.value }
    for await _ in terminated.stream { break }
    #expect(model.isConnected == false)
    #expect(model.entries.isEmpty)
  }

  @Test(.timeLimit(.minutes(1)))
  func completedPostDoesNotReopenAClosedWindow() async throws {
    let submitted = AsyncStream<Void>.makeStream()
    let release = AsyncStream<Void>.makeStream()
    let id = id
    let transport = SessionTransport(
      watch: { session in
        let feed = AsyncThrowingStream<SessionUpdate, any Error>.makeStream()
        feed.continuation.yield(
          .restored(.init(id: session, revision: 0, history: [], phase: .probe, continuation: nil))
        )
        feed.continuation.yield(.ended(revision: 0, continuation: nil))
        return feed.stream
      },
      submit: { _, command, _ in
        submitted.continuation.yield(())
        for await _ in release.stream { break }
        return Acceptance(command: command, revision: 1)
      }, abort: { _ in }
    )
    let model = SessionModel(transport: transport)
    try await model.open(id)
    let send = Task { try await model.send("original") }
    for await _ in submitted.stream { break }
    model.close()
    release.continuation.yield(())
    release.continuation.finish()
    try await send.value
    #expect(model.isConnected == false)
    #expect(model.hasPendingCommand == false)
    #expect(model.entries.isEmpty)
  }

  @Test(.timeLimit(.minutes(1)))
  func acceptedReconnectSupersededByNewSessionCannotSetItsError() async throws {
    let reconnectReached = AsyncStream<Void>.makeStream()
    let suspended = AsyncThrowingStream<SessionUpdate, any Error>.makeStream()
    let old = id
    let next = SessionID(String(repeating: "b", count: 32))
    let count = WatchCounter()
    let transport = SessionTransport(
      watch: { session in
        let number = await count.increment()
        if session == old, number == 2 {
          reconnectReached.continuation.yield(())
          return suspended.stream
        }
        let feed = AsyncThrowingStream<SessionUpdate, any Error>.makeStream()
        feed.continuation.yield(.restored(.init(
          id: session, revision: 0, history: [], phase: .probe, continuation: nil
        )))
        feed.continuation.yield(.ended(revision: 0, continuation: nil))
        return feed.stream
      }, submit: { _, command, _ in Acceptance(command: command, revision: 1) },
      abort: { _ in }
    )
    let model = SessionModel(transport: transport)
    defer { model.close() }
    try await model.open(old)
    let send = Task { try await model.send("Accepted in old session") }
    for await _ in reconnectReached.stream { break }
    try await model.open(next)
    try await send.value
    #expect(model.sessionID == next)
    #expect(model.isConnected)
    #expect(model.error == nil)
    try await model.open(old)
    #expect(model.hasPendingCommand == false)
  }

  @Test(.timeLimit(.minutes(1)))
  func cancelledOpenDoesNotCancelTheNewSelection() async throws {
    let oldFeed = AsyncThrowingStream<SessionUpdate, any Error>.makeStream()
    let watched = AsyncStream<Void>.makeStream()
    let old = id
    let next = SessionID(String(repeating: "b", count: 32))
    let transport = SessionTransport(
      watch: { session in
        if session == old {
          watched.continuation.yield(())
          return oldFeed.stream
        }
        let feed = AsyncThrowingStream<SessionUpdate, any Error>.makeStream()
        feed.continuation.yield(
          .restored(.init(id: session, revision: 0, history: [], phase: .probe, continuation: nil))
        )
        feed.continuation.yield(.ended(revision: 0, continuation: nil))
        return feed.stream
      }, submit: { _, command, _ in Acceptance(command: command, revision: 0) }, abort: { _ in }
    )
    let model = SessionModel(transport: transport)
    let opening = Task { try await model.open(old) }
    for await _ in watched.stream { break }
    try await model.open(next)
    opening.cancel()
    await #expect(throws: CancellationError.self) { try await opening.value }
    #expect(model.sessionID == next)
    #expect(model.isConnected)
    model.close()
  }
}
