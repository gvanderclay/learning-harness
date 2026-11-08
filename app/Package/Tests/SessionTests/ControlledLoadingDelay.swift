import Foundation

/// Holds the production view's delay until a test advances it, with real task cancellation.
/// A short sleep is no upper bound on elapsed time while other main-actor tests are running.
@MainActor
final class ControlledLoadingDelay {
  private(set) var durations: [Duration] = []
  private(set) var cancellations = 0
  private var pending: [UUID: CheckedContinuation<Void, any Error>] = [:]

  var pendingCount: Int { pending.count }

  func sleep(for duration: Duration) async throws {
    let id = UUID()
    durations.append(duration)
    try await withTaskCancellationHandler {
      try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<
        Void,
        any Error
      >) in
        if Task.isCancelled {
          cancellations += 1
          continuation.resume(throwing: CancellationError())
        } else {
          pending[id] = continuation
        }
      }
    } onCancel: {
      Task { @MainActor in
        guard let continuation = self.pending.removeValue(forKey: id) else { return }
        self.cancellations += 1
        continuation.resume(throwing: CancellationError())
      }
    }
  }

  func advance() {
    let continuations = Array(pending.values)
    pending.removeAll()
    for continuation in continuations { continuation.resume() }
  }

  func cancel() {
    let continuations = Array(pending.values)
    pending.removeAll()
    for continuation in continuations { continuation.resume(throwing: CancellationError()) }
  }
}
