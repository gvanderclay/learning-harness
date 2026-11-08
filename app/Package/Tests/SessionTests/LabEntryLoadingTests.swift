import AppKit
import Connection
import SwiftUI
import Testing

@testable import Session

private actor EntryCatalogGate {
  private var waiting: CheckedContinuation<LabCatalog, Never>?

  func load() async -> LabCatalog {
    await withCheckedContinuation { waiting = $0 }
  }

  func finish() {
    waiting?.resume(returning: .init(storeID: String(repeating: "a", count: 64),
                                     mechanics: .recall, labs: []))
    waiting = nil
  }
}

@Suite(.serialized)
@MainActor
struct LabEntryLoadingTests {
  @Test(.timeLimit(.minutes(1)))
  func freshStartKeepsItsIntroductionAndProgressDoesNotMoveTheGoal() async throws {
    let fixture = OffscreenReadingHost()
    defer { fixture.close() }
    let backend = EntryBackend()
    await backend.configure(labs: [])
    let (stream, release) = AsyncStream<Void>.makeStream()
    defer { release.finish() }
    var transport = backend.transport
    transport.createLearning = { mechanics, id in
      for await _ in stream { break }
      return try await backend.createLearning(mechanics, id)
    }
    var memory = LabEntryMemory()
    let model = LabEntryModel(transport: transport,
                              persistence: .init(read: { _ in memory }, write: { memory = $1 }),
                              open: { _ in })
    await model.load()
    model.openingWords = "Understand replication"
    fixture.host.rootView = AnyView(LabEntryView(model: model))
    try await fixture.wait("Goal field ready") {
      fixture.descendants(of: NSTextField.self).isEmpty == false
    }
    let starting = Task { await model.start() }
    defer { starting.cancel() }
    try await fixture.wait("Fresh start persisted") { model.hasPendingStart }
    #expect(model.isFirstLearning, "Sending must keep the first-use introduction in place")
    #expect(model.loadingMessage == "Starting your session…")
    let field = try #require(fixture.descendants(of: NSTextField.self).first {
      $0.placeholderString == "Describe what you want to understand"
    })
    let before = field.convert(.zero, to: fixture.host).y
    try await fixture.wait("Delayed start progress") {
      fixture.descendants(of: NSProgressIndicator.self).isEmpty == false
    }
    let after = field.convert(.zero, to: fixture.host).y
    #expect(abs(before - after) < 1, "Progress must not push the goal field down")
    release.yield(())
    await starting.value
  }

  @Test(.timeLimit(.minutes(1)))
  func catalogWaitShowsProgressOnlyAfterHalfASecondAndClearsWhenFinished() async throws {
    let fixture = OffscreenReadingHost()
    defer { fixture.close() }
    let gate = EntryCatalogGate()
    var transport = EntryBackend().transport
    transport.catalog = { await gate.load() }
    let model = LabEntryModel(transport: transport,
                              persistence: .init(read: { _ in .init() }, write: { _, _ in }),
                              open: { _ in })
    let delay = ControlledLoadingDelay()
    defer { delay.cancel() }
    fixture.host.rootView = AnyView(LabEntryView(model: model, delayLoading: delay.sleep))
    let load = Task { await model.load() }
    try await fixture.wait("Catalog request started before the delay") {
      model.busy && delay.pendingCount == 1
    }
    #expect(delay.durations.allSatisfy { $0 == .milliseconds(500) })
    fixture.host.layoutSubtreeIfNeeded()
    #expect(fixture.descendants(of: NSProgressIndicator.self).isEmpty,
            "A quick catalog wait must not flash a spinner")
    delay.advance()
    try await fixture.wait("Delayed catalog progress") {
      fixture.descendants(of: NSProgressIndicator.self).isEmpty == false
    }
    await gate.finish()
    await load.value
    try await fixture.wait("Catalog progress cleared") {
      fixture.descendants(of: NSProgressIndicator.self).isEmpty
    }
    let nextLoad = Task { await model.load() }
    try await fixture.wait("Next catalog request started before the delay") {
      model.busy && delay.pendingCount == 1
    }
    #expect(delay.durations.allSatisfy { $0 == .milliseconds(500) })
    fixture.host.layoutSubtreeIfNeeded()
    #expect(fixture.descendants(of: NSProgressIndicator.self).isEmpty,
            "Each request gets its own quiet interval")
    let cancelledBeforeFinish = delay.cancellations
    await gate.finish()
    await nextLoad.value
    try await fixture.wait("Quick catalog request cancelled its delay") {
      delay.cancellations > cancelledBeforeFinish && delay.pendingCount == 0
    }
    delay.advance()
    fixture.host.layoutSubtreeIfNeeded()
    #expect(fixture.descendants(of: NSProgressIndicator.self).isEmpty,
            "Finishing a quick request cancels its delayed spinner")
  }
}
