import Connection
import Foundation
import Observation

/// Per-window durable knowledge and initial Start protocol, independent of entry presentation.
/// All writes (including Resume) use the same latest pending-create-ID guard.
@MainActor @Observable
final class DurableStart {
  private(set) var memory: LabEntryMemory?
  private(set) var entryStateKnown = false
  private(set) var waitingForOwnership = false
  private let persistence: LabEntryPersistence
  private let transport: LabEntryTransport
  private let ownership: StartOwnership

  enum Completion {
    case opened(SessionID)
    case completedElsewhere(LabCatalog)
  }

  init(transport: LabEntryTransport, persistence: LabEntryPersistence,
       ownership: StartOwnership = .shared) {
    self.transport = transport
    self.persistence = persistence
    self.ownership = ownership
  }

  func reset() {
    entryStateKnown = false
    memory = nil
  }

  func load(scope: String) throws {
    memory = try persistence.read(scope)
    entryStateKnown = true
  }

  func persistIntent(scope: String, mechanics: LabCatalog.Mechanics, text: String,
                     practiceFrom: SessionID? = nil) throws {
    guard var memory, memory.pending == nil else { return }
    memory.pending = .init(mechanics: mechanics, text: text,
                           createID: UUID(), commandID: UUID(), practiceFrom: practiceFrom?.value)
    // Persist both IDs and the exact payload BEFORE either network mutation.
    try save(memory, scope: scope)
  }

  func saveCurrent(_ id: SessionID, scope: String) throws {
    guard var memory else { return }
    memory.current = id.value
    try save(memory, scope: scope)
  }

  /// Development switching rechecks authoritative state without refreshing normal local memory.
  func recheckForDevelopment(scope: String) throws {
    do {
      let latest = try persistence.read(scope)
      guard latest.pending == nil else {
        memory = latest
        throw ConnectionFailure
          .conflict("A pending start must be restored before switching sessions.")
      }
    } catch {
      entryStateKnown = false
      throw error
    }
  }

  /// Publication is synchronous under the ownership lifetime, after open/check/save succeeds.
  /// The caller keeps catalog/screen integration; this core never owns a UI task.
  func finish(scope: String, open: @MainActor (SessionID) async throws -> Void,
              openCompletedStart: Bool = false, publish: (Completion) -> Void) async throws {
    guard var memory, var intent = memory.pending else { return }
    let recoveryKey = scope + ":" + intent.createID.uuidString
    let ownsStart = try await acquireStart(recoveryKey)
    defer {
      if ownsStart {
        ownership.release(recoveryKey, cancelled: Task.isCancelled)
      }
    }
    try intent.validate()
    let latest = try persistence.read(scope)
    let expectedID = try intent.expectedSessionID()
    if latest.pending == nil, latest.current == expectedID.value {
      // Another window completed this exact Start while this one was on entry. Retire
      // its stale recovery UI without sending again or offering the saved goal as new.
      let refreshed = try await transport.catalog()
      try Task.checkCancellation()
      guard refreshed.storeID == scope else { throw ConnectionFailure.invalidResponse }
      // In-place practice retries must keep the created session visible even when an
      // earlier clear replaced the file before reporting failure.
      if openCompletedStart {
        try await open(expectedID)
        try Task.checkCancellation()
      }
      self.memory = latest
      entryStateKnown = true
      publish(openCompletedStart ? .opened(expectedID) : .completedElsewhere(refreshed))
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
    try Task.checkCancellation()
    let id: SessionID
    if let saved = intent.session {
      id = SessionID(saved)
    } else {
      if let source = intent.practiceFrom {
        id = try await transport.createPractice(
          intent.mechanics,
          intent.createID,
          SessionID(source)
        )
      } else {
        id = try await transport.createLearning(intent.mechanics, intent.createID)
      }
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
      try save(memory, scope: scope)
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
    try await open(id)
    try Task.checkCancellation()
    memory.current = id.value
    memory.pending = nil
    try save(memory, scope: scope)
    publish(.opened(id))
  }

  private func acquireStart(_ key: String) async throws -> Bool {
    defer { waitingForOwnership = false }
    return try await ownership.acquire(key) { waitingForOwnership = true }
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
      entryStateKnown = true
    } catch {
      // A write may have replaced the file before reporting failure. Until a
      // successful reload, even apparently empty local memory is not authority.
      entryStateKnown = false
      throw error
    }
  }

}
