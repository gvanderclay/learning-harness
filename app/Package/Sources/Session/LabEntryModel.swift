import Connection
import Foundation
import Observation

@MainActor @Observable
public final class LabEntryModel {
  public private(set) var catalog: LabCatalog?
  public private(set) var current: LabCatalog.SavedSession?
  public private(set) var showingSession = false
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
  private var transactionMessage = "Loading learning and labs…"
  var loadingMessage: String {
    waitingForStartRecovery ? "Another window is restoring this start…" : transactionMessage
  }
  public var waitingForStartRecovery: Bool { durableStart.waitingForOwnership }
  public private(set) var error: String?
  public private(set) var notice: String?
  private var forgetDeleted: (@MainActor (SessionID) -> Void)?
  /// A foreground catalog load failed; Start/open errors do not offer catalog reload.
  public private(set) var savedLearningLoadFailed = false
  public var openingWords = ""
  private let durableStart: DurableStart
  private var memory: LabEntryMemory? { durableStart.memory }
  private var entryStateKnown: Bool { durableStart.entryStateKnown }
  /// The session this window opened from entry or the sidebar; selected while it shows.
  private var opened: SessionID?
  /// Bumped by each catalog request, so only the newest response is applied.
  private var catalogGeneration = 0
  private let transport: LabEntryTransport
  private let openSession: @MainActor (SessionID) async throws -> Void

  public var hasPendingStart: Bool { memory?.pending != nil }
  /// Set after loading the saved state, then held through Send and its retries so the
  /// introduction does not reflow when a fresh start persists its intent.
  private(set) var isFirstLearning = false
  public var canUseDevelopmentControls: Bool {
    entryStateKnown && memory != nil && !busy && !hasPendingStart
  }
  /// Saved learning for the sidebar, newest first.
  public var savedRows: [SavedLearningRow] { SavedLearningRow.rows(catalog) }
  /// The destination being opened or shown; nil on the start screen or after a failed open.
  public var openSessionID: SessionID? { opened }
  /// Sidebar rows share the switching gate: disabled while a session opens or a start is
  /// unfinished.
  public var canOpenSaved: Bool { canUseDevelopmentControls }
  public var canStart: Bool {
    guard catalog != nil, memory != nil, entryStateKnown, !busy else { return false }
    // Recovery always uses the saved request, even if the editable draft changes.
    if hasPendingStart { return true }
    guard openingWords.count <= 4000 else { return false }
    return !openingWords.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
  }

  public convenience init(connection: BackendConnection, session: SessionModel) {
    self.init(transport: LabEntryTransport(connection: connection), persistence: .application,
              session: session)
  }

  convenience init(transport: LabEntryTransport, persistence: LabEntryPersistence,
                   session: SessionModel) {
    self.init(transport: transport, persistence: persistence, open: { try await session.open($0) })
    forgetDeleted = { [weak session] in session?.forgetDeleted($0) }
    session.onDeleted = { [weak self] in self?.sessionDeleted($0, wasOpen: true) }
  }

  init(transport: LabEntryTransport, persistence: LabEntryPersistence,
       open: @escaping @MainActor (SessionID) async throws -> Void) {
    self.transport = transport
    durableStart = DurableStart(transport: transport, persistence: persistence)
    openSession = open
  }

  /// Browsing is read-only. Only an already-persisted Start intent may send on launch.
  public func load(automaticallyRecoverStart: Bool = true) async {
    guard !busy else { return }
    transactionMessage = "Loading learning and labs…"
    isFirstLearning = false
    catalogGeneration += 1
    busy = true
    error = nil
    savedLearningLoadFailed = false
    durableStart.reset()
    current = nil
    defer { busy = false }
    var catalogLoaded = false
    do {
      let loaded = try await transport.catalog()
      try Task.checkCancellation()
      catalog = loaded
      catalogLoaded = true
      try durableStart.load(scope: loaded.storeID)
      restoreCurrent()
      isFirstLearning = current == nil && !hasPendingStart &&
        loaded.learningSessions.isEmpty && loaded.unavailableLearningSessions == 0
      if let pending = memory?.pending {
        transactionMessage = "Restoring your start…"
        openingWords = pending.text
        if automaticallyRecoverStart {
          try await finishStart()
        } else {
          error = "A saved Start must be restored before opening another session. Retry to restore it."
        }
      }
    } catch {
      if !Task
        .isCancelled {
        savedLearningLoadFailed = !catalogLoaded
        self
          .error =
          "Could not load learning or restore your start. \(failureReason(error)) Retry to reconnect."
      }
    }
  }

  public func showEntry() async {
    guard !busy else { return }
    showingSession = false
    opened = nil
    guard let catalog else { await load(); return }
    do {
      // Back must still discover another window's durable Start or an uncertain file.
      try durableStart.load(scope: catalog.storeID)
    } catch {
      await load()
      return
    }
    if hasPendingStart { await load() }
    else { await refreshSaved() }
  }

  public func resume(_ saved: LabCatalog.SavedSession) async {
    _ = await open(saved.id)
  }

  /// Opens a sidebar row in this window through the same path as Resume. The previous
  /// session is closed, not aborted: a running turn keeps running on the backend.
  public func openSaved(_ id: SessionID) async {
    guard canOpenSaved, id != openSessionID,
          catalog?.learningSessions.contains(where: { $0.id == id }) == true else { return }
    _ = await open(id)
  }

  /// Opens a course lesson's attempt through the same path as a sidebar row. It has no row:
  /// course attempts are left out of the typed-goal list.
  public func openCourseLesson(_ id: SessionID) async {
    guard canOpenSaved, id != openSessionID else { return }
    _ = await open(id)
  }

  /// Leaves the open session for its course page. The session is closed, not aborted, so a
  /// running turn keeps running, as for a saved session.
  public func closeSession() {
    showingSession = false
    opened = nil
  }

  public func deleteSaved(_ id: SessionID) async throws {
    guard canOpenSaved, let catalog,
          catalog.learningSessions.contains(where: { $0.id == id }) else { return }
    try durableStart.recheckForDevelopment(scope: catalog.storeID)
    transactionMessage = "Deleting your session…"
    busy = true
    defer { busy = false }
    do {
      try await transport.delete(id)
    } catch ConnectionFailure.missing {
      // Another window already removed it. Reconcile local presentation, not a second mutation.
    } catch {
      await refreshSaved()
      throw error
    }
    forgetDeleted?(id)
    sessionDeleted(id)
    refreshPending = true
  }

  /// Also called by an open session's terminal feed event in another window.
  func sessionDeleted(_ id: SessionID, wasOpen: Bool = false) {
    catalogGeneration += 1
    if let catalog {
      self.catalog = .init(storeID: catalog.storeID, mechanics: catalog.mechanics,
                           labs: catalog.labs,
                           learningSessions: catalog.learningSessions.filter { $0.id != id },
                           unavailableLearningSessions: catalog.unavailableLearningSessions)
    }
    if opened == id || wasOpen {
      opened = nil
      showingSession = false
      notice = "This session was deleted."
    }
    restoreCurrent()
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

  private func open(_ id: SessionID) async -> Bool {
    guard entryStateKnown, !busy, !hasPendingStart, let catalog, memory != nil
    else { return false }
    notice = nil
    transactionMessage = "Opening your session…"
    busy = true
    error = nil
    defer { busy = false }
    do {
      try durableStart.saveCurrent(id, scope: catalog.storeID)
      opened = id
      try await openSession(id)
      try Task.checkCancellation()
      showingSession = true
      return true
    } catch {
      if !Task
        .isCancelled {
        self
          .error = "Could not open the saved session. \(failureReason(error)) Select it to retry." }
      opened = nil
      showingSession = false
      return false
    }
  }

  public func start() async {
    guard canStart, let catalog, memory != nil else { return }
    notice = nil
    transactionMessage = hasPendingStart ? "Restoring your start…" : "Starting your session…"
    busy = true
    error = nil
    defer { busy = false }
    do {
      try durableStart.persistIntent(scope: catalog.storeID, mechanics: catalog.mechanics,
                                     text: openingWords)
      try await finishStart()
    } catch {
      if !Task
        .isCancelled {
        self
          .error = "Start is not finished. \(failureReason(error)) Retry to check its saved state."
      }
    }
  }

  public func startPractice(from source: SessionID) async throws {
    guard !busy, let catalog else { return }
    // Keep an uncertain existing intent so finish reconciles a possibly completed clear
    // against that original identity, rather than creating practice from the new session.
    if !entryStateKnown, !hasPendingStart { try durableStart.load(scope: catalog.storeID) }
    guard memory != nil else { return }
    if let pending = memory?.pending, pending.practiceFrom == nil {
      throw ConnectionFailure.conflict("Restore the pending start before starting practice.")
    }
    transactionMessage = "Starting practice…"
    busy = true
    defer { busy = false }
    try durableStart.persistIntent(scope: catalog.storeID, mechanics: catalog.mechanics,
                                   text: "Start practice from my saved learning material.",
                                   practiceFrom: source)
    try await finishStart(openCompletedStart: true)
  }

  private func finishStart(openCompletedStart: Bool = false) async throws {
    guard let catalog else { return }
    try await durableStart.finish(scope: catalog.storeID, open: openSession,
                                  openCompletedStart: openCompletedStart) { completion in
      switch completion {
      case .completedElsewhere(let refreshed):
        // Refetch/same-store validation succeeded before replacing stale entry presentation.
        self.catalog = refreshed
        openingWords = ""
        restoreCurrent()
        isFirstLearning = false
      case .opened(let id):
        // The saved start now owns these words; entry must not offer them as a new goal.
        openingWords = ""
        opened = id
        // Showing the session removes entry and can cancel Start. Refresh only after busy
        // ends so a slow catalog cannot hold back or cancel the completed handoff.
        refreshPending = true
        showingSession = true
      }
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
      try durableStart.recheckForDevelopment(scope: catalog.storeID)
    } catch {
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
    let ordered = catalog.learningSessions.sorted {
      if $0.updatedAt != $1.updatedAt { return $0.updatedAt > $1.updatedAt }
      if $0.createdAt != $1.createdAt { return $0.createdAt > $1.createdAt }
      return $0.id.value < $1.id.value
    }
    current = ordered.first { $0.id.value == memory?.current } ?? ordered.first
  }
}
