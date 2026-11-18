import AppKit
import Foundation
import ShortcutKit
import SwiftUI
import Testing

@MainActor
struct ShortcutChordTests {
  @Test func displayConversionAndCodableRoundTrip() throws {
    let chord = ShortcutChord("S", command: true, option: true, shift: true, control: true)
    #expect(chord.key == "s")
    #expect(chord.display == "⌃⌥⇧⌘S")
    #expect(chord.keyboardShortcut.key == KeyEquivalent("s"))
    #expect(chord.keyboardShortcut.modifiers == [.control, .option, .shift, .command])
    #expect(try JSONDecoder()
      .decode(ShortcutChord.self, from: JSONEncoder().encode(chord)) == chord)
    #expect(ShortcutChord("return", shift: true).display == "⇧Return")
    #expect(ShortcutChord("down", command: true).display == "⌘↓")
    #expect(ShortcutChord("down", command: true).keyboardShortcut.key == .downArrow)
  }

  @Test func captureUsesLogicalCharactersAndIgnoresDeviceModifiers() throws {
    let event = try keyEvent(
      "∆", ignoringModifiers: "J", flags: [.command, .option, .capsLock, .numericPad]
    )
    #expect(ShortcutChord(event: event) == ShortcutChord("j", command: true, option: true))
    let shifted = try keyEvent("J", ignoringModifiers: "J", flags: [.command, .shift, .control])
    #expect(ShortcutChord(event: shifted) == ShortcutChord(
      "j",
      command: true,
      shift: true,
      control: true
    ))
    // A hardware-position shortcut would treat these two events as the same (identical keyCode).
    let differentLayout = try keyEvent("y", ignoringModifiers: "y", flags: [.command])
    #expect(ShortcutChord(event: differentLayout) == ShortcutChord("y", command: true))
  }

  @Test(arguments: ["\r", "\n", "\u{3}"])
  func returnAndKeypadEnterNormalizeToOneKey(characters: String) throws {
    let event = try keyEvent(
      characters,
      ignoringModifiers: characters,
      flags: [.option, .numericPad]
    )
    #expect(ShortcutChord(event: event) == ShortcutChord("return", option: true))
  }

  @Test func navigationAndBackTabAreRecognizedForReservedDiagnostics() throws {
    let arrow = String(KeyEquivalent.downArrow.character)
    let down = try keyEvent(
      arrow,
      ignoringModifiers: arrow,
      flags: [.command, .numericPad, .function]
    )
    #expect(ShortcutChord(event: down) == ShortcutChord("down", command: true))
    let backtab = try keyEvent("\u{19}", ignoringModifiers: "\u{19}", flags: [.shift])
    #expect(ShortcutChord(event: backtab) == ShortcutChord("tab", shift: true))
  }

  @Test(arguments: ["", "é", "K", ">", "ab"])
  func rejectsDeadKeysUnsupportedCharactersAndUnicodeCaseFolding(characters: String) throws {
    let ignoring = characters.isEmpty ? "e" : characters
    let event = try keyEvent(characters, ignoringModifiers: ignoring, flags: [.command, .option])
    #expect(ShortcutChord(event: event) == nil)
  }

  private func keyEvent(
    _ characters: String, ignoringModifiers: String, flags: NSEvent.ModifierFlags
  ) throws -> NSEvent {
    try #require(NSEvent.keyEvent(
      with: .keyDown, location: .zero, modifierFlags: flags, timestamp: 0,
      windowNumber: 0, context: nil, characters: characters,
      charactersIgnoringModifiers: ignoringModifiers, isARepeat: false, keyCode: 38
    ))
  }
}
