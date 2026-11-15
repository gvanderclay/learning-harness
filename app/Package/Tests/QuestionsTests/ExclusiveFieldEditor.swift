import Testing

/// SwiftUI shares its field editor across never-shown windows: focusing a second window
/// removes the first one's editor/responder (FieldEditorOwnershipProofTests.twoUnshownWindows).
/// MainActor and per-suite .serialized don't prevent another suite taking it during an await.
/// Public TestScoping wraps each whole, already-serialized suite; unrelated tests stay parallel.
struct ExclusiveFieldEditor: SuiteTrait, TestScoping {
  private static let lock = FieldEditorLock()

  func provideScope(for test: Test, testCase: Test.Case?,
                    performing function: @Sendable () async throws -> Void) async throws {
    try await Self.lock.withLock(function)
  }
}

extension Trait where Self == ExclusiveFieldEditor {
  static var exclusiveFieldEditor: Self { Self() }
}

/// FIFO async ownership, never a thread-blocking lock across await. A cancelled waiter still
/// takes/releases its turn, then throws before executing a suite, so it cannot strand ownership.
private actor FieldEditorLock {
  private var held = false
  private var waiters: [CheckedContinuation<Void, Never>] = []

  func withLock(_ function: @Sendable () async throws -> Void) async throws {
    if held {
      await withCheckedContinuation { waiters.append($0) }
    } else {
      held = true
    }
    defer {
      if waiters.isEmpty {
        held = false
      } else {
        waiters.removeFirst().resume()
      }
    }
    try Task.checkCancellation()
    try await function()
  }
}
