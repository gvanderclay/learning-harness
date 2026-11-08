import AppKit
import Connection
import Foundation
import SwiftUI
import Testing

@testable import Session

/// The sidebar's sentences read in full: the sidebar list style limits rows to one line, so
/// the empty and unavailable messages were cut to "Learning you start is saved here. Ty…"
/// (seen in the running app, 2026-11-08). Offscreen; the window is never ordered.
@Suite(.serialized)
@MainActor
struct SavedLearningSidebarLayoutTests {
  private struct Sidebar: View {
    let entry: LabEntryModel
    @State var selection: SessionID?
    var body: some View {
      NavigationSplitView {
        SavedLearningSidebar(model: entry, selection: $selection)
          .navigationSplitViewColumnWidth(min: 200, ideal: 200, max: 360)
      } detail: {
        Color.clear.frame(minWidth: 480, minHeight: 420)
      }
    }
  }

  private func messageRowHeight(unavailable: Bool) async throws -> CGFloat {
    let backend = EntryBackend()
    var transport = backend.transport
    if unavailable {
      transport.catalog = {
        .init(storeID: String(repeating: "a", count: 64), mechanics: .recall, labs: [],
              learningSessions: [], unavailableLearningSessions: 2)
      }
    }
    var memory = LabEntryMemory()
    let entry = LabEntryModel(transport: transport, persistence: .init(
      read: { _ in memory }, write: { memory = $1 }
    ), open: { _ in })
    await entry.load()
    let window = NSWindow(
      contentRect: NSRect(x: 0, y: 0, width: 680, height: 500),
      styleMask: [.titled, .resizable, .fullSizeContentView], backing: .buffered, defer: true
    )
    window.isReleasedWhenClosed = false
    defer { window.close() }
    let host = NSHostingController(rootView: Sidebar(entry: entry))
    window.contentViewController = host
    window.setContentSize(NSSize(width: 680, height: 500))
    func table(_ view: NSView) -> NSTableView? {
      if let found = view as? NSTableView { return found }
      return view.subviews.lazy.compactMap(table).first
    }
    for _ in 0..<100 {
      host.view.layoutSubtreeIfNeeded()
      if let list = table(host.view), list.numberOfRows >= 2,
         let row = list.rowView(atRow: 1, makeIfNecessary: true)
      {
        return row.frame.height
      }
      try await Task.sleep(for: .milliseconds(20))
    }
    Issue.record("The sidebar's message row never appeared")
    return 0
  }

  @Test func theEmptyMessageWrapsInsteadOfTruncating() async throws {
    // One secondary line is about 16 pt; the message needs several at 200 pt.
    let height = try await messageRowHeight(unavailable: false)
    #expect(height > 40, "Message row is \(height) pt tall: one line, so it truncates")
  }

  @Test func theUnavailableMessageWrapsInsteadOfTruncating() async throws {
    let height = try await messageRowHeight(unavailable: true)
    #expect(height > 40, "Message row is \(height) pt tall: one line, so it truncates")
  }
}
