import AppKit
import Testing
import WebKit

@testable import Session

extension OffscreenReadingTests {
  @Test(.timeLimit(.minutes(1)))
  func commandDownNavigatesTheReadingPageButNotWhileEditing() async throws {
    let fixture = OffscreenReadingHost()
    defer { fixture.close() }
    try await fixture.open()
    try await fixture.settle("Long, rendered reading page") {
      fixture.geometries.last.map { $0.contentSize.height > $0.visibleRect.height + 500 } == true
    }
    let scroll = try #require(fixture.descendants(of: NSScrollView.self).first)
    let web = try #require(fixture.descendants(of: WKWebView.self).first)
    let field = try #require(fixture.descendants(of: NSTextField.self).first {
      $0.placeholderString == "Message the tutor"
    })
    func down(_ modifiers: NSEvent.ModifierFlags = [.command]) throws -> NSEvent {
      try #require(NSEvent.keyEvent(with: .keyDown, location: .zero,
                                    modifierFlags: modifiers.union([.numericPad, .function]),
                                    timestamp: 0, windowNumber: fixture.window.windowNumber,
                                    context: nil, characters: "\u{f701}",
                                    charactersIgnoringModifiers: "\u{f701}",
                                    isARepeat: false, keyCode: 125))
    }
    try await fixture.scrollNatively(to: 32)
    try await fixture.settle("Reader away from bottom") { scroll.contentView.bounds.minY < 100 }
    try #require(fixture.window.makeFirstResponder(web))
    // WebKit can claim a selection command itself; it must not navigate the outer page.
    _ = try fixture.window.performKeyEquivalent(with: down([.command, .shift]))
    #expect(scroll.contentView.bounds.minY < 100)
    try #require(fixture.window.performKeyEquivalent(with: down()))
    try await fixture.settle("Reading shortcut reached bottom") {
      fixture.geometries.last.map { $0.visibleRect.maxY >= $0.contentSize.height - 2 } == true
    }
    // Start from a populated composer. Its new line resizes the field; let that layout and
    // the reader's resulting bottom correction finish before testing keyboard navigation.
    fixture.model.draft = "one\ntwo"
    try await fixture.settle("Multiline draft rendered in the composer") {
      field.stringValue == "one\ntwo"
    }
    try await fixture.scrollNatively(to: 32)
    try await fixture.settle("Reader parked while composer owns focus") {
      scroll.contentView.bounds.minY < 100
        && fixture.geometries.last.map { $0.visibleRect.minY < 100 } == true
    }
    try #require(fixture.window.makeFirstResponder(field))
    let focusedEditor = try #require(field.currentEditor() as? NSTextView)
    try #require(fixture.window.firstResponder === focusedEditor)
    focusedEditor.setSelectedRange(.init(location: 0, length: 0))
    let key = try down()
    if !fixture.window.performKeyEquivalent(with: key) { fixture.window.sendEvent(key) }
    try await fixture.wait("Command-Down moved the insertion point") {
      focusedEditor.selectedRange() == NSRange(location: focusedEditor.string.utf16.count,
                                               length: 0)
    }
    #expect(scroll.contentView.bounds.minY < 100)
    #expect(!fixture.window.isVisible && !fixture.window.isKeyWindow)
  }
}
