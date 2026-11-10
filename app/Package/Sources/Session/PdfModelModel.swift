import Connection
import Foundation
import Observation

/// App-scoped Settings state, independent of the session command lane.
/// A GET is never consent; a lost POST receipt is reconciled only with GET.
@MainActor @Observable
public final class PdfModelModel {
  public private(set) var status: PdfModelStatus?
  public private(set) var busy = false
  public private(set) var uncertain = false
  public private(set) var error: String?
  private let transport: PdfModelTransport
  private var revision = 0
  private let delayObservation: @MainActor (Duration) async throws -> Void
  public convenience init(connection: BackendConnection) {
    self.init(transport: .init(connection: connection))
  }
  init(transport: PdfModelTransport,
       delayObservation: @escaping @MainActor (Duration) async throws -> Void = {
         try await Task.sleep(for: $0)
       }) {
    self.transport = transport
    self.delayObservation = delayObservation
  }
  public var canDownload: Bool {
    status != nil && status?.pending == false && status?.state != .ready && !busy && !uncertain
  }
  private var shouldPoll: Bool {
    (status == nil || status?.pending == true || uncertain) && error == nil && !busy
  }

  public func load() async {
    // A GET begun while POST is unresolved cannot reconcile that POST’s acceptance.
    guard !Task.isCancelled, !busy else { return }
    let generation = revision
    do {
      let value = try await transport.load()
      try Task.checkCancellation()
      guard generation == revision, !busy else { return }
      status = value; uncertain = false; error = nil
    } catch {
      guard !Task.isCancelled, generation == revision else { return }
      self.error = "Model status could not be loaded. Check Status to reconnect."
    }
  }

  /// One Settings .task owns GET, polling delay and idle/error-paused waits.
  func observe() async {
    await load() // Every visible lifetime refreshes, even cached terminal/error state.
    // SE-0475 coalesces transactions and need not deduplicate equal values.
    // Treat emissions only as wakeups; current policy guards every GET, not an event count.
    for await _ in Observations({ self.shouldPoll }) {
      while !Task.isCancelled && shouldPoll {
        do { try await delayObservation(.seconds(1)) }
        catch { return }
        guard !Task.isCancelled, shouldPoll else { break }
        await load()
      }
    }
  }

  public func download() async {
    guard canDownload, let identity = status?.model else { return }
    await change { try await self.transport.start(UUID().uuidString, identity) }
  }
  public func cancel() async {
    guard !busy, let id = status?.operationID, status?.pending == true else { return }
    await change { try await self.transport.cancel(id) }
  }
  private func change(_ operation: () async throws -> PdfModelStatus) async {
    revision += 1
    busy = true; error = nil
    defer { busy = false }
    do {
      let value = try await operation()
      try Task.checkCancellation()
      status = value; uncertain = false
    } catch {
      // Even cancellation can lose an accepted POST's response. Never resend it automatically.
      uncertain = true
      self.error = "The download request's outcome is uncertain. Check Status; do not start it again."
    }
  }
}
