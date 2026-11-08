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
  func catalogWaitShowsProgressOnlyAfterHalfASecondAndClearsWhenFinished() async throws {
    let fixture = OffscreenReadingHost()
    defer { fixture.close() }
    let gate = EntryCatalogGate()
    var transport = EntryBackend().transport
    transport.catalog = { await gate.load() }
    let model = LabEntryModel(transport: transport,
                              persistence: .init(read: { _ in .init() }, write: { _, _ in }),
                              open: { _ in })
    fixture.host.rootView = AnyView(LabEntryView(model: model))
    let load = Task { await model.load() }
    try await fixture.wait("Catalog request started") { model.busy }
    try await Task.sleep(for: .milliseconds(100))
    fixture.host.layoutSubtreeIfNeeded()
    #expect(fixture.descendants(of: NSProgressIndicator.self).isEmpty,
            "A quick catalog wait must not flash a spinner")
    try await fixture.wait("Delayed catalog progress") {
      fixture.descendants(of: NSProgressIndicator.self).isEmpty == false
    }
    await gate.finish()
    await load.value
    try await fixture.wait("Catalog progress cleared") {
      fixture.descendants(of: NSProgressIndicator.self).isEmpty
    }
    let nextLoad = Task { await model.load() }
    try await fixture.wait("Next catalog request started") { model.busy }
    try await Task.sleep(for: .milliseconds(100))
    fixture.host.layoutSubtreeIfNeeded()
    #expect(fixture.descendants(of: NSProgressIndicator.self).isEmpty,
            "Each request gets its own quiet interval")
    await gate.finish()
    await nextLoad.value
    try await Task.sleep(for: .milliseconds(550))
    fixture.host.layoutSubtreeIfNeeded()
    #expect(fixture.descendants(of: NSProgressIndicator.self).isEmpty,
            "Finishing a quick request cancels its delayed spinner")
  }
}
