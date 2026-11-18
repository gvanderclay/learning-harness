import Foundation
import Observation
import SwiftUI

/// App-local preferences; dispatch remains in the menu, focused editor or presented sheet.
@MainActor @Observable
public final class ShortcutStore {
  public static let shared = ShortcutStore(defaults: .standard)

  private let defaults: UserDefaults
  static let preferenceKey = "keyboardShortcutOverrides"

  // Missing means inherit, a present nil explicitly clears, and a chord always matches exactly.
  private typealias Overrides = [String: ShortcutChord?]

  private struct Snapshot: Codable {
    let version: Int
    let overrides: Overrides
  }

  private var overrides: Overrides

  public init(defaults: UserDefaults) {
    self.defaults = defaults
    overrides = Self.load(from: defaults)
  }

  public func slotLabels(_ action: ShortcutAction) -> [String] {
    ShortcutSlot.catalogue[action]?.map(\.label) ?? []
  }

  public func isCustomized(_ action: ShortcutAction, slot: Int = 0) -> Bool {
    guard let binding = Self.slot(action, slot) else { return false }
    return overrides[binding.id] != nil
  }

  /// One representative per editable slot, for display. Use effectiveChords or matches to
  /// dispatch every supported factory variant. The diagram's fixed Escape is not a slot.
  public func chord(_ action: ShortcutAction, slot: Int = 0) -> ShortcutChord? {
    guard let binding = Self.slot(action, slot) else { return nil }
    if let assigned = overrides[binding.id] { return assigned }
    return binding.representative
  }

  public func keyboardShortcut(_ action: ShortcutAction, slot: Int = 0) -> KeyboardShortcut? {
    chord(action, slot: slot)?.keyboardShortcut(
      localization: isCustomized(action, slot: slot) ? .custom : .automatic
    )
  }

  /// Dispatch table for consumers that need exact values (including the WebKit bridge).
  public func effectiveChords(
    _ action: ShortcutAction,
    context: ShortcutContext
  ) -> [ShortcutChord] {
    let bindings = ShortcutSlot.catalogue[action] ?? []
    let chords = bindings.flatMap { Self.resolved($0, in: context, using: overrides) }
    if action == .closeDiagram, context == .diagram { return [ShortcutChord("escape")] + chords }
    return chords
  }

  public func matches(
    _ chord: ShortcutChord,
    action: ShortcutAction,
    context: ShortcutContext
  ) -> Bool {
    effectiveChords(action, context: context).contains(chord)
  }

  public func problem(
    _ chord: ShortcutChord,
    for action: ShortcutAction,
    slot: Int = 0
  ) -> String? {
    guard let binding = Self.slot(action, slot) else { return Self.missingSlot }
    if let problem = Self.reservation(chord, for: binding) { return problem }
    var proposed = overrides
    proposed.updateValue(chord, forKey: binding.id)
    return Self.conflict(for: binding, using: proposed)
  }

  @discardableResult
  public func assign(_ chord: ShortcutChord?, to action: ShortcutAction, slot: Int = 0) -> String? {
    guard let binding = Self.slot(action, slot) else { return Self.missingSlot }
    if let chord, let problem = problem(chord, for: action, slot: slot) { return problem }
    var proposed = overrides
    proposed.updateValue(chord, forKey: binding.id)
    return save(proposed)
  }

  @discardableResult
  public func restore(_ action: ShortcutAction, slot: Int = 0) -> String? {
    guard let binding = Self.slot(action, slot) else { return Self.missingSlot }
    var proposed = overrides
    proposed.removeValue(forKey: binding.id)
    if let problem = Self.conflict(for: binding, using: proposed) { return problem }
    return save(proposed)
  }

  private static let missingSlot = "That shortcut slot is unavailable."

  private static func slot(_ action: ShortcutAction, _ index: Int) -> ShortcutSlot? {
    guard let slots = ShortcutSlot.catalogue[action],
          slots.indices.contains(index) else { return nil }
    return slots[index]
  }

  private static func resolved(
    _ slot: ShortcutSlot, in context: ShortcutContext, using values: Overrides
  ) -> [ShortcutChord] {
    guard let factory = slot.defaults[context] else { return [] }
    if let assigned = values[slot.id] { return assigned.map { [$0] } ?? [] }
    return factory
  }

  private static func conflict(for slot: ShortcutSlot, using proposed: Overrides) -> String? {
    for context in ShortcutContext.allCases where slot.contexts.contains(context) {
      let chords = Set(resolved(slot, in: context, using: proposed))
      guard !chords.isEmpty else { continue }
      for other in ShortcutSlot.all where other.id != slot.id {
        if !chords.isDisjoint(with: resolved(other, in: context, using: proposed)) {
          let title = other.action.title
          let label = other.action == slot.action ? "\(title) (\(other.label))" : title
          return "Already used by \(label). Choose a different shortcut."
        }
      }
    }
    return nil
  }

  private static func reservation(_ chord: ShortcutChord, for slot: ShortcutSlot) -> String? {
    let action = slot.action
    if chord.key == "escape" { return "Escape is reserved for Cancel and closing the diagram." }
    if chord.isKnownKey, !chord.isPrintableKey, chord.key != "return" {
      return "\(chord.display) is reserved for standard navigation or editing."
    }
    if chord.key == "return" {
      if action.isMenuAction, !chord.command {
        return "Use Command with Return for a menu shortcut."
      }
      if action == .closeDiagram && !chord.command {
        return "Use Command with Return to keep standard dialog controls available."
      }
      return nil
    }
    guard chord.isPrintableKey else { return "Use a letter, number, comma, period, or Return." }
    guard chord.command
    else { return "Use a Command combination to keep ordinary typing available." }

    if chord.option && !action.isMenuAction && slot.contexts.contains(.other) {
      // WebKit's logical event.key reflects the transformed character (⌥⌘J can be ∆).
      // Do not fall back to a physical keyboard position for the Other field.
      return "Option can change the character in the Other answer. Use Return or omit Option."
    }

    // Known editing and system commands, not an inventory of user remaps or other apps.
    // https://support.apple.com/en-us/102650
    let basicEdit = !chord.option && ["a", "f", "g", "x", "z"].contains(chord.key)
    let copyOrPaste = ["c", "v"].contains(chord.key)
    if !chord.control && (basicEdit || copyOrPaste) {
      return "\(chord.display) is reserved for standard editing."
    }
    let windowOrApp = !chord.control && ["h", "m", "q", "w"].contains(chord.key)
    let systemControl = chord.control && !chord.option && !chord.shift
      && ["d", "f", "q"].contains(chord.key) // Look Up, Full Screen, Lock Screen
    let screenshot = chord.shift && !chord.option && ["3", "4", "5", "6"].contains(chord.key)
    if windowOrApp || systemControl || screenshot {
      return "\(chord.display) is reserved for a standard macOS command."
    }
    return nil
  }

  private func save(_ proposed: Overrides) -> String? {
    guard proposed != overrides else { return nil }
    if proposed.isEmpty {
      defaults.removeObject(forKey: Self.preferenceKey)
    } else {
      guard let data = try? JSONEncoder().encode(Snapshot(version: 1, overrides: proposed)) else {
        return "Couldn't save the shortcut."
      }
      defaults.set(data, forKey: Self.preferenceKey)
    }
    overrides = proposed
    return nil
  }

  private static func load(from defaults: UserDefaults) -> Overrides {
    // Recover the whole snapshot as a unit. A custom chord can depend on a different slot
    // being cleared, so partially applying damaged data could silently steal a binding.
    guard let data = defaults.data(forKey: preferenceKey),
          let snapshot = try? JSONDecoder().decode(Snapshot.self, from: data),
          snapshot.version == 1 else { return [:] }
    for (id, chord) in snapshot.overrides {
      guard let slot = ShortcutSlot.all.first(where: { $0.id == id }) else { return [:] }
      if let chord, reservation(chord, for: slot) != nil { return [:] }
    }
    guard ShortcutSlot.all.allSatisfy({ conflict(for: $0, using: snapshot.overrides) == nil })
    else { return [:] }
    return snapshot.overrides
  }
}
