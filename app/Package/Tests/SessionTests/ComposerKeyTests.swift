import AppKit
import Connection
import Testing

@testable import Session

/// Production composer in an unshown window; events never reach the owner's desktop.
@Suite(.serialized)
@MainActor
struct ComposerKeyTests {
  @Test(.timeLimit(.minutes(1)))
  func typingImmediatelyAfterShiftReturnKeepsTheComposerNewline() async throws {
    let sent = ComposerMessages()
    let fixture = OffscreenReadingHost { _, command, action in
      await sent.record(action)
      return Acceptance(command: command, revision: 1)
    }
    defer { fixture.close() }
    try await fixture.open(history: [], mode: .teacher)
    try await fixture.wait("Enabled composer") {
      fixture.descendants(of: NSTextField.self).contains {
        $0.placeholderString == "Message the tutor" && $0.isEnabled
      }
    }
    let field = try #require(fixture.descendants(of: NSTextField.self).first {
      $0.placeholderString == "Message the tutor"
    })
    try #require(fixture.window.makeFirstResponder(field))
    try await fixture.wait("Composer focus") {
      field.currentEditor() === fixture.window.firstResponder && field.currentEditor() != nil
    }
    for character in "First" {
      send(String(character), keyCode: 0, modifiers: [], to: fixture.window) }
    let editor = try #require(field.currentEditor() as? NSTextView)
    try await fixture.wait("Initial composer text and caret") {
      fixture.model.draft == "First" && editor.string == "First" &&
        editor.selectedRange() == NSRange(location: 5, length: 0)
    }

    send("\r", keyCode: 36, modifiers: .shift, to: fixture.window)
    send("x", keyCode: 0, modifiers: [], to: fixture.window)

    try await fixture.wait("Composer binding to receive the next character") {
      fixture.model.draft.hasSuffix("x")
    }
    #expect(editor.string == "First\nx")
    #expect(editor.selectedRange() == NSRange(location: 7, length: 0))
    #expect(fixture.model.draft == "First\nx")
    #expect(await sent.texts.isEmpty, "Shift-Return does not send")

    send("\r", keyCode: 36, modifiers: [], to: fixture.window)
    try await fixture.wait("Return to send and clear the accepted draft") {
      fixture.model.draft.isEmpty
    }
    #expect(await sent.texts == ["First\nx"])
  }

  private func send(
    _ characters: String, keyCode: UInt16, modifiers: NSEvent.ModifierFlags, to window: NSWindow
  ) {
    for type in [NSEvent.EventType.keyDown, .keyUp] {
      let event = NSEvent.keyEvent(
        with: type, location: .zero, modifierFlags: modifiers, timestamp: 0,
        windowNumber: window.windowNumber, context: nil, characters: characters,
        charactersIgnoringModifiers: characters, isARepeat: false, keyCode: keyCode)
      if let event { window.sendEvent(event) }
    }
  }
}

private actor ComposerMessages {
  var texts: [String] = []

  func record(_ action: SessionAction) {
    if case .message(let text) = action { texts.append(text) }
  }
}
