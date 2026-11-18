import AppKit
import Connection
import ShortcutKit
import SwiftUI
import Testing

@testable import Session

/// Production composer in an unshown window; events never reach the owner's desktop.
extension OffscreenReadingTests {
  @Suite(.serialized)
  @MainActor
  struct ComposerKeyTests {}
}

extension OffscreenReadingTests.ComposerKeyTests {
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
    try await fixture.open(history: [])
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

  @Test(.timeLimit(.minutes(1)), arguments: [false, true], [NSEvent.ModifierFlags(), .option])
  func typingImmediatelyAfterShiftReturnKeepsTheComposerNewline(
    repeatNewline: Bool, sendModifiers: NSEvent.ModifierFlags
  ) async throws {
    let sent = ComposerMessages()
    let fixture = OffscreenReadingHost { _, command, action in
      await sent.record(action)
      return Acceptance(command: command, revision: 1)
    }
    defer { fixture.close() }
    try await fixture.open(history: [])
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

    send("\r", keyCode: 36, modifiers: .shift, to: fixture.window, release: !repeatNewline)
    #expect(editor.string == "First\n")
    if repeatNewline {
      send("\r", keyCode: 36, modifiers: .shift, to: fixture.window, isRepeat: true)
      #expect(editor.string == "First\n\n")
    }
    send("x", keyCode: 0, modifiers: [], to: fixture.window)

    try await fixture.wait("Composer binding to receive the next character") {
      fixture.model.draft.hasSuffix("x")
    }
    let expected = repeatNewline ? "First\n\nx" : "First\nx"
    #expect(editor.string == expected)
    #expect(editor.selectedRange() == NSRange(location: expected.utf16.count, length: 0))
    #expect(fixture.model.draft == expected)
    #expect(await sent.texts.isEmpty, "Shift-Return does not send")

    send("\r", keyCode: 36, modifiers: sendModifiers, to: fixture.window)
    try await fixture.wait("Return to send and clear the accepted draft") {
      fixture.model.draft.isEmpty
    }
    #expect(await sent.texts == [expected])
  }

  @Test(.timeLimit(.minutes(1)), arguments: [false, true])
  func changedSendUsesOnlyTheFocusedGoalOrComposerAndNeverTheOldReturn(goal: Bool) async throws {
    let suite = "learning-harness-send-shortcut-\(UUID().uuidString)"
    let defaults = try #require(UserDefaults(suiteName: suite))
    defer { defaults.removePersistentDomain(forName: suite) }
    let shortcuts = ShortcutStore(defaults: defaults)
    let sent = ComposerMessages()
    let fixture = OffscreenReadingHost(shortcuts: shortcuts) { _, command, action in
      await sent.record(action)
      return Acceptance(command: command, revision: 1)
    }
    defer { fixture.close() }
    let entry = LabEntryModel(
      transport: EntryBackend().transport,
      persistence: .init(read: { _ in .init() }, write: { _, _ in }), open: { _ in })
    var starts: [String] = []
    if goal {
      await entry.load()
      fixture.host.rootView = AnyView(LearningIntroductionView(model: entry, send: {
        starts.append(entry.openingWords)
      }, shortcuts: shortcuts))
    } else {
      try await fixture.open(history: [])
    }

    let placeholder = goal ? "Describe what you want to understand" : "Message the tutor"
    try await fixture.wait("Enabled learner input") {
      fixture.descendants(of: NSTextField.self).contains {
        $0.placeholderString == placeholder && $0.isEnabled
      }
    }
    let field = try #require(fixture.descendants(of: NSTextField.self).first {
      $0.placeholderString == placeholder
    })
    try #require(fixture.window.makeFirstResponder(field))
    try await fixture.wait("Learner field focus") {
      field.currentEditor() === fixture.window.firstResponder && field.currentEditor() != nil
    }
    let editor = try #require(field.currentEditor() as? NSTextView)
    let rebound = ShortcutChord("j", command: true, option: true)
    try #require(shortcuts.assign(rebound, to: .send) == nil)
    // Empty sends must still be gated, even when the chord is matched.
    send("∆", keyCode: 38, modifiers: [.command, .option], to: fixture.window, ignoring: "j")
    #expect(starts.isEmpty)
    for character in "Goal" {
      send(String(character), keyCode: 0, modifiers: [], to: fixture.window)
    }
    send("\r", keyCode: 36, modifiers: [], to: fixture.window)
    send("x", keyCode: 7, modifiers: [], to: fixture.window)
    #expect(editor.string == "Goalx")

    send("∆", keyCode: 38, modifiers: [.command, .option], to: fixture.window,
         ignoring: "j", isRepeat: true)
    #expect(starts.isEmpty)
    #expect(await sent.texts.isEmpty)
    if goal {
      send("∆", keyCode: 38, modifiers: [.command, .option], to: fixture.window, ignoring: "j")
      #expect(starts == ["Goalx"])
      starts.removeAll()
    }

    try #require(shortcuts.assign(nil, to: .send) == nil)
    send("∆", keyCode: 38, modifiers: [.command, .option], to: fixture.window, ignoring: "j")
    send("\r", keyCode: 36, modifiers: [], to: fixture.window)
    send("y", keyCode: 16, modifiers: [], to: fixture.window)
    try await fixture.wait("A cleared shortcut does not interrupt editing") {
      (goal ? entry.openingWords : fixture.model.draft) == "Goalxy"
    }
    #expect(starts.isEmpty)
    #expect(await sent.texts.isEmpty)
    if goal {
      try #require(shortcuts.restore(.send) == nil)
      send("\r", keyCode: 36, modifiers: [], to: fixture.window)
      #expect(starts == ["Goalxy"])
    } else {
      try #require(shortcuts.assign(rebound, to: .send) == nil)
      send("∆", keyCode: 38, modifiers: [.command, .option], to: fixture.window, ignoring: "j")
      try await fixture
        .wait("Rebound Send clears the accepted draft") { fixture.model.draft.isEmpty }
      #expect(await sent.texts == ["Goalxy"])
    }
  }

  @Test(.timeLimit(.minutes(1)))
  func goalOptionReturnEditsUntilTheLearnerExplicitlyRebindsSend() async throws {
    let suite = "learning-harness-goal-option-return-\(UUID().uuidString)"
    let defaults = try #require(UserDefaults(suiteName: suite))
    defer { defaults.removePersistentDomain(forName: suite) }
    let shortcuts = ShortcutStore(defaults: defaults)
    let fixture = OffscreenReadingHost(shortcuts: shortcuts)
    defer { fixture.close() }
    let entry = LabEntryModel(
      transport: EntryBackend().transport,
      persistence: .init(read: { _ in .init() }, write: { _, _ in }), open: { _ in })
    await entry.load()
    var starts: [String] = []
    fixture.host.rootView = AnyView(LearningIntroductionView(model: entry, send: {
      starts.append(entry.openingWords)
    }, shortcuts: shortcuts))
    let placeholder = "Describe what you want to understand"
    try await fixture.wait("Editable goal field") {
      fixture.descendants(of: NSTextField.self).contains {
        $0.placeholderString == placeholder && $0.isEnabled
      }
    }
    let field = try #require(fixture.descendants(of: NSTextField.self).first {
      $0.placeholderString == placeholder
    })
    try #require(fixture.window.makeFirstResponder(field))
    try await fixture.wait("Goal editor focus") {
      field.currentEditor() === fixture.window.firstResponder && field.currentEditor() != nil
    }
    let editor = try #require(field.currentEditor() as? NSTextView)
    for character in "Goal" {
      send(String(character), keyCode: 0, modifiers: [], to: fixture.window)
    }
    try #require(entry.canStart)
    send("\r", keyCode: 36, modifiers: .option, to: fixture.window)
    send("x", keyCode: 7, modifiers: [], to: fixture.window)
    #expect(editor.string == "Goal\nx")
    #expect(editor.selectedRange() == NSRange(location: 6, length: 0))
    #expect(starts.isEmpty, "Factory Option-Return must edit, not start learning")

    // The same editor also handles a held factory Shift-Return without restoring a stale
    // caret when the immediately following character arrives.
    send("\r", keyCode: 36, modifiers: .shift, to: fixture.window, release: false)
    #expect(editor.string == "Goal\nx\n")
    send("\r", keyCode: 36, modifiers: .shift, to: fixture.window, isRepeat: true)
    #expect(editor.string == "Goal\nx\n\n")
    send("y", keyCode: 16, modifiers: [], to: fixture.window)
    let expected = "Goal\nx\n\ny"
    #expect(editor.string == expected)
    #expect(editor.selectedRange() == NSRange(location: expected.utf16.count, length: 0))
    try await fixture.wait("The goal draft receives the exact edit sequence") {
      entry.openingWords == expected
    }
    #expect(starts.isEmpty)

    try #require(shortcuts.assign(ShortcutChord("return", option: true), to: .send) == nil)
    send("\r", keyCode: 36, modifiers: [], to: fixture.window)
    send("\r", keyCode: 36, modifiers: .option, to: fixture.window, isRepeat: true)
    #expect(starts.isEmpty)
    #expect(editor.string == expected)
    send("\r", keyCode: 36, modifiers: .option, to: fixture.window)
    #expect(starts == [expected], "An explicit Send assignment takes precedence")
  }

  private func send(
    _ characters: String, keyCode: UInt16, modifiers: NSEvent.ModifierFlags,
    to window: NSWindow, ignoring: String? = nil, isRepeat: Bool = false, release: Bool = true
  ) {
    for type in release ? [NSEvent.EventType.keyDown, .keyUp] : [.keyDown] {
      let event = NSEvent.keyEvent(
        with: type, location: .zero, modifierFlags: modifiers, timestamp: 0,
        windowNumber: window.windowNumber, context: nil, characters: characters,
        charactersIgnoringModifiers: ignoring ?? characters,
        isARepeat: type == .keyDown && isRepeat,
        keyCode: keyCode)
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
