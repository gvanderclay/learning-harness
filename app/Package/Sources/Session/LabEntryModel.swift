import Connection
import Foundation
import Observation

@MainActor @Observable
public final class LabEntryModel {
  public private(set) var catalog: LabCatalog?
  public private(set) var selected: LabCatalog.Lab?
  public private(set) var current: LabCatalog.SavedSession?
  public private(set) var currentLab: LabCatalog.Lab?
  public private(set) var showingSession = false
  public private(set) var choosing = false
  public private(set) var busy = false
  public private(set) var error: String?
  public var openingWords = ""
  private var memory: LabEntryMemory?
  private let persistence: LabEntryPersistence
  private let transport: LabEntryTransport
  private let openSession: @MainActor (SessionID) async throws -> Void

  public var hasPendingStart: Bool { memory?.pending != nil }
  public var canStart: Bool {
    catalog != nil && memory != nil && selected != nil && !busy
      && openingWords.count <= 4000
  }

  public init(connection: BackendConnection, session: SessionModel) {
    transport = LabEntryTransport(connection: connection)
    persistence = .application
    openSession = { try await session.open($0) }
  }

  init(transport: LabEntryTransport, persistence: LabEntryPersistence,
       open: @escaping @MainActor (SessionID) async throws -> Void) {
    self.transport = transport
    self.persistence = persistence
    openSession = open
  }

  /// Browsing is read-only. Only an already-persisted Start intent may send on launch.
  public func load() async {
    guard !busy else { return }
    busy = true
    error = nil
    catalog = nil
    memory = nil
    selected = nil
    current = nil
    currentLab = nil
    defer { busy = false }
    do {
      let loaded = try await transport.catalog()
      try Task.checkCancellation()
      catalog = loaded
      memory = try persistence.read(loaded.storeID)
      restoreCurrent()
      if let pending = memory?.pending {
        selected = loaded.labs.first { $0.id == pending.lab }
        openingWords = pending.text
        try await finishStart()
      } else {
        choosing = current == nil
      }
    } catch {
      if !Task
        .isCancelled {
        self
          .error =
          "Could not load labs or restore your start. \(failureReason(error)) Retry to reconnect." }
    }
  }

  public func chooseAnother() {
    guard !busy, !hasPendingStart else { return }
    selected = nil
    choosing = true
    showingSession = false
    error = nil
  }

  public func select(_ lab: LabCatalog.Lab) {
    guard !busy, !hasPendingStart,
          catalog?.labs.contains(where: { $0.id == lab.id }) == true else { return }
    selected = lab
    openingWords = ""
    error = nil
  }

  public func back() {
    guard !busy, !hasPendingStart else { return }
    selected = nil
    choosing = current == nil
    error = nil
  }

  public func showEntry() async {
    guard !busy else { return }
    showingSession = false
    selected = nil
    choosing = false
    await load()
  }

  public func resume(_ saved: LabCatalog.SavedSession) async {
    guard !busy, !hasPendingStart, let catalog, var memory,
          catalog.labs.contains(where: { $0.sessions.contains(where: { $0.id == saved.id }) })
    else { return }
    busy = true
    error = nil
    defer { busy = false }
    do {
      memory.current = saved.id.value
      try save(memory, scope: catalog.storeID)
      try await openSession(saved.id)
      try Task.checkCancellation()
      showingSession = true
    } catch {
      if !Task
        .isCancelled {
        self.error = "Could not open the saved session. \(failureReason(error)) Retry Resume." }
    }
  }

  public func start() async {
    guard canStart, let catalog, let selected, var memory else { return }
    busy = true
    error = nil
    defer { busy = false }
    do {
      if memory.pending == nil {
        let text = openingWords.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
          ? "Start the probe for this lab." : openingWords
        memory.pending = .init(lab: selected.id, mechanics: catalog.mechanics, text: text,
                               createID: UUID(), commandID: UUID())
        // Persist both IDs and the exact payload BEFORE either network mutation.
        try save(memory, scope: catalog.storeID)
      }
      try await finishStart()
    } catch {
      if !Task
        .isCancelled {
        self
          .error = "Start is not finished. \(failureReason(error)) Retry to check its saved state."
      }
    }
  }

  private func finishStart() async throws {
    guard let catalog, var memory, var intent = memory.pending else { return }
    guard catalog.labs.contains(where: { $0.id == intent.lab }) else {
      throw ConnectionFailure
        .invalid("The selected lab is no longer available. Your start is kept.")
    }
    try Task.checkCancellation()
    let id: SessionID
    if let saved = intent.session {
      id = SessionID(saved)
    } else {
      id = try await transport.create(intent.lab, intent.mechanics, intent.createID)
      intent.session = id.value
      memory.pending = intent
      try save(memory, scope: catalog.storeID)
    }
    try Task.checkCancellation()
    let command = CommandID(intent.commandID)
    let action = SessionAction.message(intent.text)
    // A lost receipt is not evidence of non-acceptance. Check the fingerprint in the
    // backend's acceptance lane, without replaying a turn, before sending a missing command.
    if try await !transport.accepted(id, command, action) {
      try Task.checkCancellation()
      _ = try await transport.submit(id, command, action)
    }
    try Task.checkCancellation()
    try await openSession(id)
    memory.current = id.value
    memory.pending = nil
    try save(memory, scope: catalog.storeID)
    showingSession = true
  }

  private func save(_ next: LabEntryMemory, scope: String) throws {
    // Do not overwrite a pending start changed by another window. Main-actor
    // access keeps this check/write atomic within the app's single process.
    let latest = try persistence.read(scope)
    guard latest.pending?.createID == memory?.pending?.createID else {
      throw ConnectionFailure
        .conflict("Another window changed the pending start. Reload labs to restore it.")
    }
    try persistence.write(scope, next)
    memory = next
  }

  private func failureReason(_ error: any Error) -> String {
    switch error {
    case ConnectionFailure.unauthorized:
      return "The launch token was refused. Relaunch the app with its backend."
    case ConnectionFailure.missing:
      return "The lab or saved session is unavailable."
    case ConnectionFailure.invalid(let message), ConnectionFailure.conflict(let message),
         ConnectionFailure.unavailable(let message):
      return message
    case ConnectionFailure.invalidResponse:
      return "The backend response or saved entry file is invalid."
    default:
      return "The connection or local entry file is unavailable."
    }
  }

  private func restoreCurrent() {
    guard let catalog else { return }
    let candidates = catalog.labs.flatMap { lab in lab.sessions.map { (lab, $0) } }
    let ordered = candidates.sorted {
      if $0.1.updatedAt != $1.1.updatedAt { return $0.1.updatedAt > $1.1.updatedAt }
      if $0.1.createdAt != $1.1.createdAt { return $0.1.createdAt > $1.1.createdAt }
      if $0.0.id != $1.0.id { return $0.0.id < $1.0.id }
      return $0.1.id.value < $1.1.id.value
    }
    let chosen = ordered.first { $0.1.id.value == memory?.current } ?? ordered.first
    currentLab = chosen?.0
    current = chosen?.1
  }
}
