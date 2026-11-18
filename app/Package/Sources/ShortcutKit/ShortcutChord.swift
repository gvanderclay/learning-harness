import AppKit
import SwiftUI

/// A logical key, not a hardware position. The four modifiers are independent of keyboard
/// locks, keypad location and other device flags.
public struct ShortcutChord: Hashable, Codable, Sendable {
  public private(set) var key: String
  public var command: Bool
  public var option: Bool
  public var shift: Bool
  public var control: Bool

  public init(
    _ key: String, command: Bool = false, option: Bool = false,
    shift: Bool = false, control: Bool = false
  ) {
    // Only fold ASCII case; a non-ASCII key must not become an unrelated ASCII binding.
    self.key = key.utf8.allSatisfy { $0 < 128 } ? key.lowercased() : key
    self.command = command
    self.option = option
    self.shift = shift
    self.control = control
  }

  private enum CodingKeys: String, CodingKey {
    case key, command, option, shift, control
  }

  public init(from decoder: any Decoder) throws {
    let container = try decoder.container(keyedBy: CodingKeys.self)
    let storedKey = try container.decode(String.self, forKey: .key)
    self.init(
      storedKey,
      command: try container.decode(Bool.self, forKey: .command),
      option: try container.decode(Bool.self, forKey: .option),
      shift: try container.decode(Bool.self, forKey: .shift),
      control: try container.decode(Bool.self, forKey: .control)
    )
    guard key == storedKey, isKnownKey else {
      throw DecodingError.dataCorruptedError(forKey: .key, in: container,
                                             debugDescription: "Invalid logical shortcut key.")
    }
  }

  public init?(event: NSEvent) {
    guard event.type == .keyDown || event.type == .keyUp,
          let characters = event.charactersIgnoringModifiers, characters.count == 1,
          event.characters?.isEmpty == false,
          let character = characters.first else { return nil }
    let flags = event.modifierFlags
    self.init(
      Self.logicalKey(character), command: flags.contains(.command),
      option: flags.contains(.option),
      shift: flags.contains(.shift), control: flags.contains(.control)
    )
    guard isKnownKey else { return nil }
  }

  public init?(press: KeyPress) {
    let flags = press.modifiers
    self.init(
      Self.logicalKey(press.key.character), command: flags.contains(.command),
      option: flags.contains(.option), shift: flags.contains(.shift),
      control: flags.contains(.control)
    )
    guard isKnownKey else { return nil }
  }

  /// Modifier glyphs follow the order used in macOS menus.
  public var display: String {
    (control ? "⌃" : "") + (option ? "⌥" : "") + (shift ? "⇧" : "") + (command ? "⌘" : "")
      + (Self.namedKeys[key]?.label ?? key.uppercased())
  }

  /// An explicitly specified binding. For menu items, use the store's projection to retain
  /// automatic system localization for factory defaults.
  public var keyboardShortcut: KeyboardShortcut {
    keyboardShortcut(localization: .custom)
  }

  var isPrintableKey: Bool {
    guard key.utf8.count == 1, let byte = key.utf8.first else { return false }
    return (97...122).contains(byte) || (48...57).contains(byte) || key == "." || key == ","
  }

  var isKnownKey: Bool { Self.namedKeys[key] != nil || isPrintableKey }

  func keyboardShortcut(localization: KeyboardShortcut.Localization) -> KeyboardShortcut {
    var flags: EventModifiers = []
    if command { flags.insert(.command) }
    if option { flags.insert(.option) }
    if shift { flags.insert(.shift) }
    if control { flags.insert(.control) }
    // Validation rejects unknown keys before they reach this projection.
    let equivalent = Self.namedKeys[key]?.equivalent
      ?? KeyEquivalent(isPrintableKey ? key.first ?? "\u{0}" : "\u{0}")
    return KeyboardShortcut(equivalent, modifiers: flags, localization: localization)
  }

  private typealias NamedKey = (equivalent: KeyEquivalent, label: String)
  private static let namedKeys: [String: NamedKey] = [
    "return": (.return, "Return"),
    "escape": (.escape, "Esc"),
    "tab": (.tab, "Tab"),
    "space": (.space, "Space"),
    "delete": (.delete, "Delete"),
    "forwarddelete": (.deleteForward, "Forward Delete"),
    "up": (.upArrow, "↑"),
    "down": (.downArrow, "↓"),
    "left": (.leftArrow, "←"),
    "right": (.rightArrow, "→"),
    "home": (.home, "Home"),
    "end": (.end, "End"),
    "pageup": (.pageUp, "Page Up"),
    "pagedown": (.pageDown, "Page Down"),
    "clear": (.clear, "Clear"),
  ]

  private static func logicalKey(_ character: Character) -> String {
    // Keypad Enter (ETX) and Backtab use different event characters from Return and Tab.
    switch character {
    case "\r", "\n", "\u{3}": "return"
    case "\u{19}": "tab"
    case "\u{8}": "delete"
    default:
      namedKeys.first { $0.value.equivalent.character == character }?.key ?? String(character)
    }
  }
}
