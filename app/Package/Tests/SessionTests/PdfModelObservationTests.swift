import Connection
import Foundation
import Testing
@testable import Session

@MainActor
struct PdfModelObservationTests {
  @Test(.timeLimit(.minutes(1)))
  func successfulCheckStatusResumesTheSameObservationScope() async throws {
    let backend = ObservationBackend()
    let delay = ControlledLoadingDelay()
    let model = PdfModelModel(transport: backend.transport, delayObservation: delay.sleep)
    let observation = Task { await model.observe() }
    defer { observation.cancel(); delay.cancel() }
    try await wait { delay.pendingCount == 1 }
    #expect(backend.loads == 1, "Nil initial state resolves immediately")
    backend.failure = true
    delay.advance()
    try await wait { model.error != nil }
    #expect(model.status?.pending == true)
    #expect(delay.pendingCount == 0, "GET errors pause even while pending")
    #expect(backend.loads == 2)
    await model.load()
    await model.load()
    #expect(backend.loads == 4, "Failed explicit checks do not retry themselves")
    #expect(delay.pendingCount == 0)
    backend.failure = false
    await model.load()
    try await wait { delay.pendingCount == 1 }
    #expect(
      backend.loads == 5,
      "Successful Check Status resumes the existing scope, not another GET"
    )
    backend.value = backend.status(.ready)
    delay.advance()
    try await wait { model.status?.state == .ready }
    #expect(delay.pendingCount == 0)
    #expect(delay.durations.allSatisfy { $0 == .seconds(1) })
    observation.cancel()
    await observation.value
    delay.advance()
    #expect(backend.loads == 6, "Terminal success stops periodic GETs")
    #expect(backend.starts.isEmpty && backend.cancels.isEmpty)
  }

  @Test(.timeLimit(.minutes(1)))
  func getStartedBeforeMutationCannotReconcileItsLostReceipt() async throws {
    let backend = ObservationBackend()
    backend.value = backend.status(.missing)
    let model = PdfModelModel(transport: backend.transport)
    await model.load()
    backend.holdGET = true
    let stale = Task { await model.load() }
    try await wait { backend.reads.count == 1 }
    let start = Task { await model.download() }
    try await wait { backend.mutation != nil }
    #expect(model.busy)
    let calls = backend.loads
    await model.load()
    #expect(backend.loads == calls, "GET cannot start during unresolved POST")
    backend.replyGET(backend.status(.ready))
    await stale.value
    #expect(model.status?.state == .missing)
    backend.replyMutation(throwing: ConnectionFailure.unavailable("Lost receipt"))
    await start.value
    #expect(model.uncertain)
    #expect(backend.starts.count == 1)
    #expect(backend.starts.first?.1 == backend.value.model)
    backend.holdGET = false
    backend.value = backend.status(.downloading)
    await model.load()
    #expect(!model.uncertain)
    #expect(model.status?.pending == true)
    #expect(backend.starts.count == 1 && backend.cancels.isEmpty)
  }

  @Test(.timeLimit(.minutes(1)), arguments: [false, true])
  func lateCancelledGETCannotReplaceReopenedStatusOrError(fails: Bool) async throws {
    let backend = ObservationBackend()
    let model = PdfModelModel(transport: backend.transport)
    backend.holdGET = true
    let old = Task { await model.observe() }
    try await wait { backend.reads.count == 1 }
    old.cancel()
    backend.holdGET = false
    backend.value = backend.status(.ready)
    let reopened = Task { await model.observe() }
    defer { reopened.cancel() }
    try await wait { model.status?.state == .ready }
    if fails {
      backend.replyGET(throwing: ConnectionFailure.unavailable("Late cancelled failure"))
    } else {
      backend.replyGET(backend.status(.failed))
    }
    await old.value
    #expect(model.status?.state == .ready)
    #expect(model.error == nil)
    reopened.cancel()
    await reopened.value
    #expect(backend.starts.isEmpty && backend.cancels.isEmpty)
  }

  @Test(.timeLimit(.minutes(1)), arguments: ["get", "delay", "paused"])
  func closeCancelsEveryWaitAndReopenRefreshes(place: String) async throws {
    let backend = ObservationBackend()
    let delay = ControlledLoadingDelay()
    let getDelay = ControlledLoadingDelay()
    let model = PdfModelModel(transport: backend.transport, delayObservation: delay.sleep)
    if place == "get" { backend.getDelay = getDelay }
    if place == "paused" {
      await model.load()
      backend.failure = true
    }
    let observation = Task { await model.observe() }
    defer { observation.cancel(); delay.cancel(); getDelay.cancel() }
    try await wait {
      switch place {
      case "get": getDelay.pendingCount == 1
      case "delay": delay.pendingCount == 1
      default: model.error != nil
      }
    }
    observation.cancel()
    await observation.value
    #expect(getDelay.pendingCount == 0 && delay.pendingCount == 0)
    if place == "get" { #expect(getDelay.cancellations == 1) }
    if place == "delay" { #expect(delay.cancellations == 1) }
    let calls = backend.loads
    delay.advance()
    getDelay.advance()
    #expect(backend.loads == calls)
    backend.getDelay = nil
    backend.failure = false
    backend.value = backend.status(.ready)
    let reopened = Task { await model.observe() }
    defer { reopened.cancel() }
    try await wait { model.status?.state == .ready && model.error == nil }
    reopened.cancel()
    await reopened.value
    #expect(backend.loads == calls + 1)
    #expect(backend.starts.isEmpty && backend.cancels.isEmpty)
  }

  @Test(.timeLimit(.minutes(1)))
  func idleScopeWakesForApprovedDownloadAndReopenReconcilesLostCancelWithoutReplay() async throws {
    let backend = ObservationBackend()
    backend.value = backend.status(.missing)
    let delay = ControlledLoadingDelay()
    let model = PdfModelModel(transport: backend.transport, delayObservation: delay.sleep)
    let observation = Task { await model.observe() }
    defer { observation.cancel(); delay.cancel() }
    try await wait { model.status?.state == .missing }
    let start = Task { await model.download() }
    try await wait { backend.mutation != nil }
    backend.replyMutation(backend.status(.downloading))
    await start.value
    try await wait { delay.pendingCount == 1 }
    #expect(backend.starts.count == 1)
    let cancel = Task { await model.cancel() }
    try await wait { backend.mutation != nil }
    #expect(backend.cancels == ["approved"], "Cancel targets only the current operation")
    backend.replyMutation(throwing: ConnectionFailure.unavailable("Lost cancel receipt"))
    await cancel.value
    #expect(model.uncertain)
    let calls = backend.loads
    observation.cancel()
    await observation.value
    delay.advance()
    #expect(backend.loads == calls, "Closing does not reconcile or replay the lost POST")
    let reopened = Task { await model.observe() }
    defer { reopened.cancel() }
    try await wait { delay.pendingCount == 1 && !model.uncertain }
    #expect(backend.loads == calls + 1, "Reopening reconciles with GET only")
    backend.value = backend.status(.cancelled)
    delay.advance()
    try await wait { model.status?.state == .cancelled }
    reopened.cancel()
    await reopened.value
    #expect(backend.starts.count == 1 && backend.cancels == ["approved"])
  }

  @Test(.timeLimit(.minutes(1)), arguments: [false, true])
  func getCompletedAfterMutationCannotOverwriteItsResult(fails: Bool) async throws {
    let backend = ObservationBackend()
    backend.value = backend.status(.missing)
    let model = PdfModelModel(transport: backend.transport)
    await model.load()
    backend.holdGET = true
    let stale = Task { await model.load() }
    try await wait { backend.reads.count == 1 }
    let start = Task { await model.download() }
    try await wait { backend.mutation != nil }
    backend.replyMutation(backend.status(.downloading))
    await start.value
    if fails {
      backend.replyGET(throwing: ConnectionFailure.unavailable("Stale error"))
    } else {
      backend.replyGET(backend.status(.ready))
    }
    await stale.value
    #expect(model.status?.state == .downloading)
    #expect(model.error == nil && !model.uncertain)
  }

  @Test(.timeLimit(.minutes(1)))
  func equalPendingReceiptsPollOnlyWhenTheDelayAdvances() async throws {
    let backend = ObservationBackend()
    let delay = ControlledLoadingDelay()
    let model = PdfModelModel(transport: backend.transport, delayObservation: delay.sleep)
    let observation = Task { await model.observe() }
    defer { observation.cancel(); delay.cancel() }
    try await wait { delay.pendingCount == 1 }
    for expectedLoads in 2...4 {
      delay.advance()
      try await wait { backend.loads == expectedLoads && delay.pendingCount == 1 }
      #expect(model.status == backend.value)
    }
    #expect(delay.durations == Array(repeating: .seconds(1), count: 4))
    observation.cancel()
    await observation.value
    #expect(backend.loads == 4)
    #expect(delay.cancellations == 1)
    #expect(backend.starts.isEmpty && backend.cancels.isEmpty)
  }

  @Test func cancelledScopeDoesNotStartAHiddenGET() async {
    let backend = ObservationBackend()
    let model = PdfModelModel(transport: backend.transport)
    let observation = Task { await model.observe() }
    observation.cancel() // Still on MainActor: observe has not entered yet.
    await observation.value
    #expect(backend.loads == 0)
  }

  private func wait(_ predicate: () -> Bool) async throws {
    let deadline = ContinuousClock.now + .seconds(8)
    while !predicate() {
      try Task.checkCancellation()
      guard ContinuousClock.now < deadline else {
        throw ObservationTestFailure.deadline
      }
      await Task.yield()
    }
  }
}

private enum ObservationTestFailure: Error { case deadline }

/// Focused fake transport: controlled GET/POST receipts can deliberately ignore cancellation.
@MainActor
private final class ObservationBackend {
  var loads = 0
  var starts: [(String, PdfModelStatus.Identity)] = []
  var cancels: [String] = []
  var failure = false
  var holdGET = false
  var getDelay: ControlledLoadingDelay?
  var reads: [CheckedContinuation<PdfModelStatus, any Error>] = []
  var mutation: CheckedContinuation<PdfModelStatus, any Error>?
  var value = PdfModelStatus(
    model: .init(name: "EmbeddingGemma 2", estimatedBytes: 310000000,
                 repo: "pinned", revision: "rev", sha256: "hash"),
    state: .downloading, operationID: "approved"
  )

  var transport: PdfModelTransport {
    .init(load: { try await self.load() },
          start: { try await self.start($0, $1) },
          cancel: { try await self.cancel($0) })
  }

  func status(_ state: PdfModelStatus.State) -> PdfModelStatus {
    .init(model: value.model, state: state, operationID: "approved")
  }

  func load() async throws -> PdfModelStatus {
    loads += 1
    if let getDelay { try await getDelay.sleep(for: .zero) }
    if holdGET {
      return try await withCheckedThrowingContinuation { reads.append($0) }
    }
    if failure { throw ConnectionFailure.unavailable("GET disconnected") }
    return value
  }

  func start(_ id: String, _ identity: PdfModelStatus.Identity) async throws -> PdfModelStatus {
    starts.append((id, identity))
    return try await withCheckedThrowingContinuation { mutation = $0 }
  }

  func cancel(_ id: String) async throws -> PdfModelStatus {
    cancels.append(id)
    return try await withCheckedThrowingContinuation { mutation = $0 }
  }

  func replyGET(_ value: PdfModelStatus) { reads.removeFirst().resume(returning: value) }
  func replyGET(throwing error: any Error) { reads.removeFirst().resume(throwing: error) }
  func replyMutation(_ value: PdfModelStatus) {
    self.value = value
    mutation?.resume(returning: value); mutation = nil
  }
  func replyMutation(throwing error: any Error) {
    mutation?.resume(throwing: error); mutation = nil
  }
}
