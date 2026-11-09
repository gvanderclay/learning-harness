import AppKit
import Connection
import Testing

@testable import Session

/// Production composer in an unshown window; events never reach the owner's desktop.
@Suite(.serialized)
@MainActor
struct ComposerKeyTests {
  /// AX clients address the cell or its active editor; direct text insertion need not
  /// arrive inside keyDown. These paths must enable Send without a Return committing it.
  /// The host forces layout while waiting, so this proves draft synchronization and Send
  /// state after layout; it cannot rule out deferred rendering in an inactive/occluded window
  /// or the live report, and does not exercise Orca's actual input delivery.
  @Test(.timeLimit(.minutes(1)), arguments: [
    "cellValue", "cellLegacyValue", "editorValue", "editorLegacyValue", "insertText",
  ])
  func inputWithoutKeyDownUpdatesSend(method: String) async throws {
    OffscreenReadingHost.requestAccessibilityTree()
    let fixture = OffscreenReadingHost()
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
    let editor = try #require(field.currentEditor() as? NSTextView)
    let cell = try #require(field.cell)
    func edit(_ text: String) {
      switch method {
      case "cellValue": cell.setAccessibilityValue(text)
      case "cellLegacyValue":
        _ = cell.perform(NSSelectorFromString("accessibilitySetValue:forAttribute:"),
                         with: text as NSString, with: "AXValue" as NSString)
      case "editorValue": editor.setAccessibilityValue(text)
      case "editorLegacyValue":
        _ = editor.perform(NSSelectorFromString("accessibilitySetValue:forAttribute:"),
                           with: text as NSString, with: "AXValue" as NSString)
      default:
        editor.insertText(
          text,
          replacementRange: NSRange(location: 0, length: editor.string.utf16.count))
      }
    }
    func sendEnabled() -> Bool? {
      func find(_ node: NSObject, depth: Int = 0) -> NSObject? {
        guard depth < 12 else { return nil }
        if node.responds(to: NSSelectorFromString("accessibilityLabel")),
           node.value(forKey: "accessibilityLabel") as? String == "Send" { return node }
        // WebKit's remote nodes don't implement these selectors; skip them safely.
        guard node.responds(to: NSSelectorFromString("accessibilityChildrenInNavigationOrder"))
        else { return nil }
        return (node.value(forKey: "accessibilityChildrenInNavigationOrder") as? [NSObject] ?? [])
          .lazy.compactMap { find($0, depth: depth + 1) }.first
      }
      return find(fixture.host)?.value(forKey: "accessibilityEnabled") as? Bool
    }
    try await fixture.wait("Empty Send is disabled") { sendEnabled() == false }
    for text in ["Explain single-flight", " \n", "Follow-up"] {
      edit(text)
      #expect(editor.string == text)
      try await fixture.wait("Input updates the draft and Send without Return") {
        fixture.model.draft == text
          && sendEnabled() == !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
      }
      #expect(field.stringValue == text)
    }
    fixture.sink.finish()
    try await fixture.wait("Disconnection still disables Send with text present") {
      fixture.model.isConnected == false && sendEnabled() == false
    }
    #expect(fixture.model.draft == "Follow-up")
  }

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
