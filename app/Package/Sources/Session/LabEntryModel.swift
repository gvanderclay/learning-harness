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
  public private(set) var busy = false {
    // A refresh asked for while busy runs once the transaction settles, so its trigger
    // (a turn ending, a question appearing) is not lost.
    didSet {
      guard !busy, refreshPending else { return }
      refreshPending = false
      drainingRefresh = Task { await refreshSaved() }
    }
  }
  private var refreshPending = false
  /// The refresh started when busy ended; tests await it.
  private(set) var drainingRefresh: Task<Void, Never>?
  private(set) var loadingMessage = "Loading learning and labs…"
  public private(set) var waitingForStartRecovery = false
  public private(set) var error: String?
  public var openingWords = ""
  private var memory: LabEntryMemory?
  private var entryStateKnown = false
  /// The session this window opened from entry or the sidebar; selected while it shows.
  private var opened: SessionID?
  /// Bumped by each catalog request, so only the newest response is applied.
  private var catalogGeneration = 0
  private let persistence: LabEntryPersistence
  private let transport: LabEntryTransport
  private let openSession: @MainActor (SessionID) async throws -> Void
  /// Windows share one backend and durable entry file. A suspended Start retains ownership
  /// across awaits so a restored/new window cannot recover the same intent concurrently.
  private static var startsInFlight: Set<String> = []
  private enum StartRelease: Sendable { case cancelled, settled }
  private static var startWaiters: [String: [UUID: AsyncStream<StartRelease>.Continuation]] = [:]

  public var hasPendingStart: Bool { memory?.pending != nil }
  /// Set after loading the saved state, then held through Send and its retries so the
  /// introduction does not reflow when a fresh start persists its intent.
  private(set) var isFirstLearning = false
  public var canUseDevelopmentControls: Bool {
    entryStateKnown && memory != nil && !busy && !hasPendingStart
  }
  /// Saved learning for the sidebar, newest first. Legacy probes stay on the start screen.
  public var savedRows: [SavedLearningRow] { SavedLearningRow.rows(catalog) }
  /// This window's open session, the sidebar's selection; nil on the start screen.
  public var openSessionID: SessionID? { showingSession ? opened : nil }
  /// Sidebar rows share the switching gate: disabled while a session opens or a start is
  /// unfinished.
  public var canOpenSaved: Bool { canUseDevelopmentControls }
  public var canStart: Bool {
    guard catalog != nil, memory != nil, entryStateKnown, !busy else { return false }
    // Recovery always uses the saved request, even if the editable draft changes.
    if hasPendingStart { return true }
    guard openingWords.count <= 4000 else { return false }
    if let selected { return LabCatalog.isStartableLabID(selected.id) }
    return !openingWords.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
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
  public func load(automaticallyRecoverStart: Bool = true) async {
    guard !busy else { return }
    loadingMessage = "Loading learning and labs…"
    isFirstLearning = false
    catalogGeneration += 1
    busy = true
    error = nil
    catalog = nil
    entryStateKnown = false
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
      entryStateKnown = true
      restoreCurrent()
      isFirstLearning = current == nil && !hasPendingStart &&
        loaded.learningSessions.isEmpty && loaded.unavailableLearningSessions == 0 &&
        loaded.labs.allSatisfy { $0.sessions.isEmpty && $0.unavailableSessions == 0 }
      if let pending = memory?.pending {
        loadingMessage = "Restoring your start…"
        selected = loaded.labs.first { $0.id == pending.lab }
        openingWords = pending.text
        if automaticallyRecoverStart {
          try await finishStart()
        } else {
          error = "A saved Start must be restored before opening another session. Retry to restore it."
        }
      } else {
        choosing = current == nil
      }
    } catch {
      if !Task
        .isCancelled {
        self
          .error =
          "Could not load learning or restore your start. \(failureReason(error)) Retry to reconnect."
      }
    }
  }

  public func chooseAnother() {
    guard entryStateKnown, !busy, !hasPendingStart else { return }
    selected = nil
    choosing = true
    showingSession = false
    opened = nil
    error = nil
  }

  public func select(_ lab: LabCatalog.Lab) {
    guard entryStateKnown, !busy, !hasPendingStart,
          catalog?.labs.contains(where: { $0.id == lab.id }) == true else { return }
    selected = lab
    openingWords = ""
    error = nil
  }

  public func back() {
    guard entryStateKnown, !busy, !hasPendingStart else { return }
    selected = nil
    choosing = current == nil
    error = nil
  }

  public func showEntry() async {
    guard !busy else { return }
    showingSession = false
    opened = nil
    selected = nil
    choosing = false
    await load()
  }

  public func resume(_ saved: LabCatalog.SavedSession) async {
    _ = await open(saved)
  }

  /// Opens a sidebar row in this window through the same path as Resume. The previous
  /// session is closed, not aborted: a running turn keeps running on the backend.
  public func openSaved(_ id: SessionID) async {
    guard canOpenSaved, id != openSessionID,
          let saved = catalog?.learningSessions.first(where: { $0.id == id }) else { return }
    if await open(saved) == false, showingSession, !Task.isCancelled {
      // The earlier session is already closed; show the failure on the start screen.
      showingSession = false
      opened = nil
    }
  }

  /// Refetches the list in the background so the sidebar's statuses stay current. A failure
  /// keeps the existing rows; the page's own state is untouched.
  public func refreshSaved() async {
    guard !busy else {
      refreshPending = true
      return
    }
    guard let catalog, entryStateKnown else { return }
    try? await refetchCatalog(scope: catalog.storeID)
  }

  private func refetchCatalog(scope: String) async throws {
    catalogGeneration += 1
    let generation = catalogGeneration
    let fresh = try await transport.catalog()
    try Task.checkCancellation()
    guard generation == catalogGeneration, fresh.storeID == scope, catalog != nil else { return }
    catalog = fresh
    restoreCurrent()
  }

  private func open(_ saved: LabCatalog.SavedSession) async -> Bool {
    guard entryStateKnown, !busy, !hasPendingStart, let catalog, var memory,
          (catalog.learningSessions.contains(where: { $0.id == saved.id }) ||
            catalog.labs.contains(where: { $0.sessions.contains(where: { $0.id == saved.id }) }))
    else { return false }
    loadingMessage = "Opening your session…"
    busy = true
    error = nil
    defer { busy = false }
    do {
      memory.current = saved.id.value
      try save(memory, scope: catalog.storeID)
      try await openSession(saved.id)
      try Task.checkCancellation()
      opened = saved.id
      showingSession = true
      return true
    } catch {
      if !Task
        .isCancelled {
        self.error = "Could not open the saved session. \(failureReason(error)) Retry Resume." }
      return false
    }
  }

  public func start() async {
    guard canStart, let catalog, var memory else { return }
    loadingMessage = hasPendingStart ? "Restoring your start…" : "Starting your session…"
    busy = true
    error = nil
    defer { busy = false }
    do {
      if memory.pending == nil {
        let text = selected != nil &&
          openingWords.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
          ? "Start the probe for this lab." : openingWords
        memory.pending = .init(lab: selected?.id, mechanics: catalog.mechanics, text: text,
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
    let recoveryKey = catalog.storeID + ":" + intent.createID.uuidString
    let ownsStart = try await acquireStart(recoveryKey)
    defer {
      if ownsStart {
        Self.releaseStart(recoveryKey, reason: Task.isCancelled ? .cancelled : .settled)
      }
    }
    try intent.validate()
    let latest = try persistence.read(catalog.storeID)
    if latest.pending == nil, latest.current == (try intent.expectedSessionID()).value {
      // Another window completed this exact Start while this one was on entry. Retire
      // its stale recovery UI without sending again or offering the saved goal as new.
      let refreshed = try await transport.catalog()
      try Task.checkCancellation()
      guard refreshed.storeID == catalog.storeID else { throw ConnectionFailure.invalidResponse }
      self.catalog = refreshed
      self.memory = latest
      selected = nil
      openingWords = ""
      restoreCurrent()
      isFirstLearning = false
      choosing = current == nil
      return
    }
    guard let latestIntent = latest.pending, latestIntent.createID == intent.createID else {
      throw ConnectionFailure
        .conflict("Another window changed the pending start. Reload learning to restore it.")
    }
    // The previous owner may have saved the session ID before being cancelled. Continue
    // from that durable progress while retaining the exact original request and IDs.
    memory = latest
    intent = latestIntent
    self.memory = latest
    try intent.validate()
    guard ownsStart else {
      throw ConnectionFailure.unavailable(
        "Another window could not restore this start. Retry to check its saved state."
      )
    }
    if let lab = intent.lab, !catalog.labs.contains(where: { $0.id == lab }) {
      throw ConnectionFailure
        .invalid("The selected lab is no longer available. Your start is kept.")
    }
    try Task.checkCancellation()
    let id: SessionID
    if let saved = intent.session {
      id = SessionID(saved)
    } else if let lab = intent.lab {
      id = try await transport.create(lab, intent.mechanics, intent.createID)
    } else {
      id = try await transport.createLearning(intent.mechanics, intent.createID)
    }
    try Task.checkCancellation()
    guard id == (try intent.expectedSessionID()) else {
      throw ConnectionFailure
        .invalid(
          "The saved session does not match this start's creation identity. Your start is kept."
        )
    }
    if intent.session == nil {
      intent.session = id.value
      memory.pending = intent
      try save(memory, scope: catalog.storeID)
    }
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
    try Task.checkCancellation()
    memory.current = id.value
    memory.pending = nil
    try save(memory, scope: catalog.storeID)
    // The saved start now owns these words; entry must not offer them as a new goal.
    openingWords = ""
    opened = id
    // New learning joins the sidebar now rather than when its first turn ends. Fetch before
    // showing the session: showing it removes entry, which cancels this Start's task. A failed
    // list does not undo the completed Start.
    try? await refetchCatalog(scope: catalog.storeID)
    showingSession = true
  }

  /// A settled owner's waiters inspect the saved result; only cancellation hands ownership on.
  private func acquireStart(_ key: String) async throws -> Bool {
    let originalMessage = loadingMessage
    defer {
      waitingForStartRecovery = false
      loadingMessage = originalMessage
    }
    try Task.checkCancellation()
    while !Self.startsInFlight.insert(key).inserted {
      waitingForStartRecovery = true
      loadingMessage = "Another window is restoring this start…"
      let waiter = UUID()
      let wake = AsyncStream<StartRelease>.makeStream()
      Self.startWaiters[key, default: [:]][waiter] = wake.continuation
      // The release reason wakes a waiter; task cancellation also ends this wait.
      // Registration and ownership checks are on the main actor, without a polling gap.
      var signal = wake.stream.makeAsyncIterator()
      let reason = await signal.next()
      Self.startWaiters[key]?[waiter] = nil
      if Self.startWaiters[key]?.isEmpty == true { Self.startWaiters[key] = nil }
      try Task.checkCancellation()
      if case .cancelled? = reason { continue }
      return false
    }
    return true
  }

  private static func releaseStart(_ key: String, reason: StartRelease) {
    startsInFlight.remove(key)
    let waiters = startWaiters.removeValue(forKey: key) ?? [:]
    for signal in waiters.values {
      signal.yield(reason)
      signal.finish()
    }
  }

  private func save(_ next: LabEntryMemory, scope: String) throws {
    // Do not overwrite a pending start changed by another window. Main-actor
    // access keeps this check/write atomic within the app's single process.
    do {
      let latest = try persistence.read(scope)
      guard latest.pending?.createID == memory?.pending?.createID else {
        throw ConnectionFailure
          .conflict("Another window changed the pending start. Reload learning to restore it.")
      }
      try persistence.write(scope, next)
      memory = next
    } catch {
      // A write may have replaced the file before reporting failure. Until a
      // successful reload, even apparently empty local memory is not authority.
      entryStateKnown = false
      throw error
    }
  }

  /// The same gate backs native enablement and the entire programmatic create/open
  /// transaction. No other entry action can acquire the SessionModel during it.
  public func performDevelopmentAction(_ action: @MainActor () async throws -> Void) async throws {
    guard canUseDevelopmentControls, let catalog else {
      throw ConnectionFailure
        .conflict("Finish or restore the initial start before switching sessions.")
    }
    do {
      let latest = try persistence.read(catalog.storeID)
      guard latest.pending == nil else {
        memory = latest
        throw ConnectionFailure
          .conflict("A pending start must be restored before switching sessions.")
      }
    } catch {
      entryStateKnown = false
      self.error = "Entry state changed or is uncertain. Retry to restore it before switching sessions."
      throw error
    }
    busy = true
    defer { busy = false }
    // Whatever the development action opens replaces the session this window had selected.
    opened = nil
    try Task.checkCancellation()
    try await action()
    try Task.checkCancellation()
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
    let candidates: [(LabCatalog.Lab?, LabCatalog.SavedSession)] =
      catalog.labs.flatMap { lab in lab.sessions.map { (lab, $0) } } +
      catalog.learningSessions.map { (nil, $0) }
    let ordered = candidates.sorted {
      if $0.1.updatedAt != $1.1.updatedAt { return $0.1.updatedAt > $1.1.updatedAt }
      if $0.1.createdAt != $1.1.createdAt { return $0.1.createdAt > $1.1.createdAt }
      if $0.0?.id != $1.0?.id { return ($0.0?.id ?? "") < ($1.0?.id ?? "") }
      return $0.1.id.value < $1.1.id.value
    }
    let chosen = ordered.first { $0.1.id.value == memory?.current } ?? ordered.first
    currentLab = chosen?.0
    current = chosen?.1
  }
}
