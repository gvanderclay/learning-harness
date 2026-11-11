import Connection
import Foundation
import Testing
@testable import Session

/// Captured against the original entry implementation before the durable protocol moved.
@MainActor
struct DurableStartCharacterizationTests {
  @Test func openingObservesPendingAndClearPrecedesEntryPublication() async throws {
    let backend = EntryBackend()
    let fixture = StartCharacterizationMemory()
    var entry: LabEntryModel?
    let model = LabEntryModel(
      transport: backend.transport, persistence: fixture.persistence,
      open: { id in
        fixture.events.append("open")
        #expect(fixture.memory.pending?.session == id.value)
        #expect(fixture.memory.current == nil)
        #expect(entry?.hasPendingStart == true)
        #expect(entry?.showingSession == false)
        #expect(entry?.openingWords == "  Exact goal\n")
      }
    )
    entry = model
    fixture.onClear = {
      #expect(model.showingSession == false)
      #expect(model.openingWords == "  Exact goal\n")
    }
    await model.load()
    model.openingWords = "  Exact goal\n"
    await model.start()
    await model.drainingRefresh?.value
    #expect(fixture.events == ["intent", "session", "open", "clear"])
    #expect(model.showingSession)
    #expect(model.openingWords.isEmpty)
    #expect(fixture.memory.pending == nil)
    #expect(fixture.memory.current != nil)
  }

  @Test(arguments: [false, true])
  func completedElsewhereRefetchFailureKeepsLocalPendingAndIntroduction(
    wrongScope: Bool
  ) async throws {
    let backend = EntryBackend()
    await backend.configure(labs: [])
    let fixture = StartCharacterizationMemory()
    let first = LabEntryModel(
      transport: backend.transport, persistence: fixture.persistence,
      open: { _ in Issue.record("The stale window must stay on entry.") }
    )
    await first.load()
    first.openingWords = "Retain the pending goal"
    await backend.configure(.beforeSend)
    await first.start()
    let pending = try #require(fixture.memory.pending)
    let other = LabEntryModel(
      transport: backend.transport, persistence: fixture.persistence, open: { _ in }
    )
    await other.load()
    await other.drainingRefresh?.value
    #expect(other.showingSession)
    #expect(fixture.memory.pending == nil)
    if wrongScope {
      await backend.configure(scope: String(repeating: "b", count: 64))
    } else {
      await backend.configure(.catalog)
    }
    await first.start()
    #expect(first.error != nil)
    #expect(first.catalog?.storeID == String(repeating: "a", count: 64))
    #expect(first.hasPendingStart)
    #expect(first.isFirstLearning)
    #expect(first.openingWords == pending.text)
    #expect(first.current == nil)
    #expect(first.showingSession == false)
    #expect(first.canOpenSaved == false)
    #expect(first.canStart, "Only explicit recovery is offered after failed refetch.")
    #expect(await backend.learningCreates.count == 1)
    #expect(await backend.checks.count == 2)
    #expect(await backend.sends.count == 1)
  }
}

@MainActor
private final class StartCharacterizationMemory {
  var memory = LabEntryMemory()
  var events: [String] = []
  var onClear: (() -> Void)?
  var persistence: LabEntryPersistence {
    .init(read: { _ in self.memory }, write: { _, next in
      if next.pending == nil {
        self.onClear?()
        self.events.append("clear")
      } else {
        self.events.append(next.pending?.session == nil ? "intent" : "session")
      }
      self.memory = next
    })
  }
}
