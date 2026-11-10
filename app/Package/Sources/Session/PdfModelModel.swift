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
  public init(connection: BackendConnection) { transport = .init(connection: connection) }
  init(transport: PdfModelTransport) { self.transport = transport }
  public var canDownload: Bool {
    status != nil && status?.pending == false && status?.state != .ready && !busy && !uncertain
  }
  var observationNeeded: Bool { status == nil || status?.pending == true || uncertain }

  public func load() async {
    // A GET begun while POST is unresolved cannot reconcile that POST’s acceptance.
    guard !busy else { return }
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

  /// Called only by the Settings view's managed .task while visible.
  func observe() async {
    await load()
    while !Task.isCancelled && observationNeeded && error == nil {
      do { try await Task.sleep(for: .seconds(1)) }
      catch { return }
      await load()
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
