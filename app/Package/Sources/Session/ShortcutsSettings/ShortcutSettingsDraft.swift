import ShortcutKit

/// Stages a single proposed change. Store validation is live, not cached with the key press.
struct ShortcutSettingsDraft {
  let action: ShortcutAction
  var slot = 0
  private(set) var candidate: ShortcutChord?
  private var failure: String?

  var keycaps: [String] {
    guard let candidate else { return [] }
    let display = candidate.display
    let modifiers = display.prefix { "⌃⌥⇧⌘".contains($0) }
    return modifiers.map(String.init) + [String(display.dropFirst(modifiers.count))]
  }

  var hint: String {
    candidate == nil ? "Press a combination. Esc cancels." : "Ready to use."
  }

  mutating func resetCandidate() {
    candidate = nil
    failure = nil
  }

  mutating func record(_ chord: ShortcutChord) {
    candidate = chord
    failure = nil
  }

  mutating func rejectInput() {
    candidate = nil
    failure = "These keys can’t be recorded. Try a different combination."
  }

  @MainActor
  func current(in store: ShortcutStore) -> ShortcutChord? {
    store.chord(action, slot: slot)
  }

  @MainActor
  func problem(in store: ShortcutStore) -> String? {
    if let failure { return failure }
    return candidate.flatMap { store.problem($0, for: action, slot: slot) }
  }

  @MainActor
  func canApply(in store: ShortcutStore) -> Bool {
    guard let candidate else { return false }
    return candidate != current(in: store) && problem(in: store) == nil
  }

  @MainActor
  mutating func apply(to store: ShortcutStore) -> Bool {
    guard let candidate, canApply(in: store) else { return false }
    failure = store.assign(candidate, to: action, slot: slot)
    return failure == nil
  }

  @MainActor
  mutating func clear(in store: ShortcutStore) -> Bool {
    resetCandidate()
    failure = store.assign(nil, to: action, slot: slot)
    return failure == nil
  }

  @MainActor
  mutating func restore(in store: ShortcutStore) -> Bool {
    resetCandidate()
    failure = store.restore(action, slot: slot)
    return failure == nil
  }
}
