import AppKit
import Connection
import SwiftUI
import Testing

@testable import Session

@Suite(.serialized)
@MainActor
struct AllowedFoldersViewTests {
  @Test(.timeLimit(.minutes(1)), arguments: [420.0, 520.0])
  func pdfSettingsRemainAvailableWhileFolderSettingsAreBusy(width: Double) async throws {
    OffscreenReadingHost.requestAccessibilityTree()
    let fixture = OffscreenReadingHost()
    defer { fixture.close() }
    let (stream, sink) = AsyncStream<AllowedFolders>.makeStream()
    defer { sink.finish() }
    let folders = AllowedFoldersModel(transport: .init(load: {
      for await value in stream { return value }
      throw CancellationError()
    }, save: { _ in .init(folders: []) }))
    let identity = PdfModelStatus.Identity(name: "EmbeddingGemma 2", estimatedBytes: 310000000,
                                           repo: "pinned", revision: "revision", sha256: "hash")
    let pdf = PdfModelModel(transport: .init(
      load: { .init(model: identity, state: .missing) },
      start: { id, model in .init(model: model, state: .ready, operationID: id) },
      cancel: { _ in .init(model: identity, state: .cancelled) }
    ))
    fixture.window.setContentSize(.init(width: width, height: 900))
    fixture.host
      .rootView = AnyView(AllowedFoldersView(model: folders, pdfModel: pdf).frame(width: width))
    try await fixture.wait("PDF section beside busy folders") {
      folders.busy && pdf.status?.state == .missing
        && (try? fixture.accessibilityElement("Download Model")) != nil
    }
    let download = try fixture.accessibilityElement("Download Model")
    #expect(download.value(forKey: "accessibilityEnabled") as? Bool == true)
    let add = try fixture.accessibilityElement("Add Folder…")
    #expect(add.value(forKey: "accessibilityEnabled") as? Bool == false)
    #expect(fixture.host.frame.width <= width + 1)
    let frame = try #require(download.value(forKey: "accessibilityFrame") as? NSRect)
    let contentFrame = fixture.window.convertToScreen(fixture.host.frame)
    #expect(frame.minX >= contentFrame.minX && frame.maxX <= contentFrame.maxX)
    #expect(PdfModelSection.disclosure.contains("Indexing stays local"))
    #expect(PdfModelSection.disclosure.contains("sent to your selected model provider"))
    sink.yield(.init(folders: []))
    try await fixture.wait("Folders finished and controls refreshed") {
      folders
        .busy == false &&
        ((try? fixture.accessibilityElement("Add Folder…"))?
          .value(forKey: "accessibilityEnabled") as? Bool) == true
    }
    #expect((try fixture.accessibilityElement("Add Folder…"))
      .value(forKey: "accessibilityEnabled") as? Bool == true)
  }

  @Test(.timeLimit(.minutes(1)))
  func checkStatusRestartsManagedObservationAfterPollingFailure() async throws {
    OffscreenReadingHost.requestAccessibilityTree()
    let fixture = OffscreenReadingHost()
    defer { fixture.close() }
    let (reads, sink) = AsyncThrowingStream<PdfModelStatus, any Error>.makeStream()
    defer { sink.finish() }
    var calls = 0
    var cancelled = false
    var disappeared = false
    let identity = PdfModelStatus.Identity(name: "EmbeddingGemma 2", estimatedBytes: 310000000,
                                           repo: "pinned", revision: "rev", sha256: "hash")
    let pending = PdfModelStatus(model: identity, state: .downloading, operationID: "approved")
    let pdf = PdfModelModel(transport: .init(
      load: {
        await MainActor.run { calls += 1 }
        let count = await MainActor.run { calls }
        if count == 2 { throw ConnectionFailure.unavailable("GET disconnected") }
        if count == 4 || count == 5 {
          for try await value in reads { return value }
          await MainActor.run { cancelled = Task.isCancelled }
          throw CancellationError()
        }
        return count < 4 ? pending : .init(model: identity, state: .ready)
      },
      start: { _, _ in Issue.record("Observation must not POST"); return pending },
      cancel: { _ in Issue.record("Observation must not cancel approved work"); return pending }
    ))
    fixture.host.rootView = AnyView(Form { PdfModelSection(model: pdf) }.frame(width: 520)
      .onDisappear { disappeared = true })
    try await fixture.wait("Polling failure offers explicit reconciliation") {
      calls == 2 && pdf.error != nil &&
        (try? fixture.accessibilityElement("Check Status")) != nil
    }
    #expect(pdf.status?.pending == true)
    _ = try fixture.accessibilityElement("Check Status")
      .perform(NSSelectorFromString("accessibilityPerformPress"))
    try await fixture.wait("Successful pending Check Status resumes model-owned polling") {
      calls == 4 && pdf.error == nil
    }
    #expect(pdf.status?.state == .downloading)
    sink.yield(.init(model: identity, state: .ready))
    try await fixture.wait("Recovered observer displays terminal state without leaving Settings") {
      calls == 4 && pdf.status?.state == .ready &&
        fixture.descendants(of: NSProgressIndicator.self).isEmpty
    }
    fixture.host.rootView = AnyView(EmptyView())
    try await fixture.wait("Terminal Settings lifetime disappeared") { disappeared }
    fixture.host.rootView = AnyView(Form { PdfModelSection(model: pdf) }.frame(width: 520))
    try await fixture.wait("Reopening refreshes even cached terminal status") { calls == 5 }
    fixture.host.rootView = AnyView(EmptyView())
    try await fixture.wait("Leaving Settings cancels its managed GET") { cancelled }
    #expect(pdf.status?.state == .ready, "Cancelled observation must not replace terminal state")
    fixture.host.rootView = AnyView(Form { PdfModelSection(model: pdf) }.frame(width: 520))
    try await fixture.wait("Reopening Settings refreshes the terminal backend state") {
      calls >= 6 && pdf.status?.state == .ready
    }
  }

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
    let delay = ControlledLoadingDelay()
    defer { delay.cancel() }
    fixture.host.rootView = AnyView(AllowedFoldersView(model: model, delayLoading: delay.sleep))
    try await fixture.wait("Allowed folders loading before the delay") {
      model.busy && delay.pendingCount == 1
    }
    #expect(delay.durations.allSatisfy { $0 == .milliseconds(500) })
    #expect(model.loadingMessage == "Loading folders…")
    fixture.host.layoutSubtreeIfNeeded()
    #expect(fixture.descendants(of: NSProgressIndicator.self).isEmpty)
    delay.advance()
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
    try await fixture.wait("Reload delay armed") { delay.pendingCount == 1 }
    #expect(delay.durations.allSatisfy { $0 == .milliseconds(500) })
    delay.advance()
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
