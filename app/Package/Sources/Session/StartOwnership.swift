import Foundation

/// Single-process ownership across suspended Start transactions, keyed by store/create identity.
/// Production windows share this pool; independent fake fixture groups may inject their own.
@MainActor
final class StartOwnership {
  static let shared = StartOwnership()
  private var startsInFlight: Set<String> = []
  private enum Release: Sendable { case cancelled, settled }
  private var waiters: [String: [UUID: AsyncStream<Release>.Continuation]] = [:]

  /// A settled owner's waiters inspect saved state; only cancellation hands ownership on.
  func acquire(_ key: String, onWait: () -> Void) async throws -> Bool {
    try Task.checkCancellation()
    while !startsInFlight.insert(key).inserted {
      onWait()
      let waiter = UUID()
      let wake = AsyncStream<Release>.makeStream()
      waiters[key, default: [:]][waiter] = wake.continuation
      // Registration and acquisition are main-actor atomic, without a polling gap.
      // AsyncStream cancellation ends this wait without releasing another owner.
      var signal = wake.stream.makeAsyncIterator()
      let reason = await signal.next()
      waiters[key]?[waiter] = nil
      if waiters[key]?.isEmpty == true { waiters[key] = nil }
      try Task.checkCancellation()
      if case .cancelled? = reason { continue }
      return false
    }
    return true
  }

  func release(_ key: String, cancelled: Bool) {
    startsInFlight.remove(key)
    let signals = waiters.removeValue(forKey: key) ?? [:]
    for signal in signals.values {
      signal.yield(cancelled ? .cancelled : .settled)
      signal.finish()
    }
  }
}
