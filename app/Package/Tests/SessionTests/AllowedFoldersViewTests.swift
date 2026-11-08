import AppKit
import Connection
import SwiftUI
import Testing

@testable import Session

@Suite(.serialized)
@MainActor
struct AllowedFoldersViewTests {
  @Test(.timeLimit(.minutes(1)))
  func settingsLoadUsesDelayedProgressAndClearsItForAnEmptyList() async throws {
    let fixture = OffscreenReadingHost()
    defer { fixture.close() }
    let (stream, sink) = AsyncStream<AllowedFolders>.makeStream()
    defer { sink.finish() }
    let model = AllowedFoldersModel(transport: .init(load: {
      for await folders in stream { return folders }
      throw CancellationError()
    }, save: { _ in
      for await folders in stream { return folders }
      throw CancellationError()
    }))
    fixture.host.rootView = AnyView(AllowedFoldersView(model: model))
    try await fixture.wait("Allowed folders loading") { model.busy }
    #expect(model.loadingMessage == "Loading folders…")
    try await Task.sleep(for: .milliseconds(100))
    fixture.host.layoutSubtreeIfNeeded()
    #expect(fixture.descendants(of: NSProgressIndicator.self).isEmpty)
    try await fixture.wait("Delayed settings progress") {
      fixture.descendants(of: NSProgressIndicator.self).isEmpty == false
    }
    sink.yield(.init(folders: []))
    try await fixture.wait("Empty folders loaded") { model.folders?.folders.isEmpty == true }
    try await fixture.wait("Settings progress cleared") {
      fixture.descendants(of: NSProgressIndicator.self).isEmpty
    }
    let reload = Task { await model.load() }
    try await fixture.wait("Previously loaded folders reloading") { model.busy }
    #expect(model.folders != nil)
    #expect(model.loadingMessage == "Loading folders…", "Reloading is still a load")
    try await fixture.wait("Delayed reload progress") {
      fixture.descendants(of: NSProgressIndicator.self).isEmpty == false
    }
    sink.yield(.init(folders: []))
    await reload.value

    let reset = Task { await model.reset() }
    try await fixture.wait("Folders updating") { model.busy }
    #expect(model.loadingMessage == "Updating folders…")
    sink.yield(.init(folders: []))
    await reset.value
  }
}
