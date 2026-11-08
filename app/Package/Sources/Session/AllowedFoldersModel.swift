import Connection
import Foundation
import Observation

/// The Allowed folders setting. The backend owns the saved list; every change replaces it
/// whole and the window shows what the backend saved, never an optimistic copy.
@MainActor @Observable
public final class AllowedFoldersModel {
  public private(set) var folders: AllowedFolders?
  public private(set) var busy = false
  private(set) var loadingMessage = "Loading folders…"
  public private(set) var error: String?
  private let transport: AllowedFoldersTransport

  public init(connection: BackendConnection) {
    transport = AllowedFoldersTransport(connection: connection)
  }

  init(transport: AllowedFoldersTransport) {
    self.transport = transport
  }

  public func load() async {
    await run("Loading folders…") { try await self.transport.load() }
  }

  /// Adds folders the learner chose in the system folder picker; already-allowed ones are kept once.
  public func add(_ urls: [URL]) async {
    guard let current = folders?.folders.map(\.path) else { return }
    let added = urls.map { $0.standardizedFileURL.path(percentEncoded: false) }
      .filter { !current.contains(Self.trimmed($0)) }
    guard !added.isEmpty else { return }
    await run("Updating folders…") { try await self.transport.save(current + added) }
  }

  public func remove(_ path: String) async {
    guard let current = folders?.folders.map(\.path), current.contains(path) else { return }
    await run("Updating folders…") { try await self.transport.save(current.filter { $0 != path }) }
  }

  /// Replaces an unreadable saved list with an empty one, the only way to repair it here.
  public func reset() async {
    await run("Updating folders…") { try await self.transport.save([]) }
  }

  private func run(_ message: String,
                   _ operation: @escaping @Sendable () async throws -> AllowedFolders) async {
    guard !busy else { return }
    loadingMessage = message
    busy = true
    error = nil
    defer { busy = false }
    do {
      folders = try await operation()
    } catch {
      self.error = Self.message(error)
    }
  }

  /// The backend drops a directory URL's trailing slash; compare the same way.
  private static func trimmed(_ path: String) -> String {
    path.count > 1 && path.hasSuffix("/") ? String(path.dropLast()) : path
  }

  private static func message(_ error: any Error) -> String {
    switch error as? ConnectionFailure {
    case .invalid(let message), .conflict(let message), .unavailable(let message):
      message
    case .unauthorized: "The app is not authorized with the backend. Relaunch it."
    default: "Allowed folders could not be loaded or saved. Try again."
    }
  }
}
