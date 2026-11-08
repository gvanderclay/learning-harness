import AppKit
import Connection
import SwiftUI
import Testing

@testable import Session

@Suite(.serialized)
@MainActor
struct LabChooserLayoutTests {
  @Test func oneLabKeepsTheChooserCompact() {
    let fixture = OffscreenReadingHost()
    defer { fixture.close() }
    fixture.host.rootView = AnyView(LabChooserView(labs: [
      .init(id: "cache", name: "Cache", goal: "Study concurrent cache misses.", sessions: []),
    ], block: nil, choose: { _ in }).fixedSize(horizontal: false, vertical: true))
    fixture.host.layoutSubtreeIfNeeded()
    #expect(fixture.host.fittingSize.height < 300)
  }

  @Test(.timeLimit(.minutes(1)))
  func thirtyLabsFitInABoundedScrollableCatalog() async throws {
    let fixture = OffscreenReadingHost()
    defer { fixture.close() }
    let labs: [LabCatalog.Lab] = (1...30).map { index in
      .init(id: "lab-\(index)", name: "Lab \(index)", goal: String(
        repeating: "Explore how concurrent readers share the same cached result. ", count: 4
      ),
      sessions: [])
    }
    fixture.host.rootView = AnyView(
      LabChooserView(labs: labs, block: nil, choose: { _ in })
        .fixedSize(horizontal: false, vertical: true)
    )
    fixture.host.layoutSubtreeIfNeeded()
    #expect(fixture.host.fittingSize.height <= 600, "The explanation and catalog fit a popover")
    try await fixture.wait("Catalog scroll view") {
      fixture.descendants(of: NSScrollView.self).isEmpty == false
    }
    let scroll = try #require(fixture.descendants(of: NSScrollView.self).first)
    let document = try #require(scroll.documentView)
    try await fixture.wait("Overflowing catalog") {
      document.frame.height > scroll.contentView.bounds.height * 3
    }
    #expect(scroll.contentView.bounds.height <= 360)
    #expect(scroll.contentView.bounds.height > 0)
    let bottom = document.frame.height - scroll.contentView.bounds.height
    scroll.contentView.scroll(to: NSPoint(x: 0, y: bottom))
    scroll.reflectScrolledClipView(scroll.contentView)
    #expect(abs(scroll.contentView.bounds.maxY - document.frame.height) < 2,
            "The last lab is reachable by scrolling without growing the popover")
  }
}
