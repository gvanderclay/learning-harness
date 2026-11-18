import Foundation

/// Complete editable choice state only. No answer key, backend command or arbitrary selector
/// crosses the bridge. A revision belongs to one page generation, not to the saved card.
struct ChoiceSnapshot: Codable, Equatable {
  let card: String
  let generation: String
  let revision: Int
  let kind: String
  let selected: [String]
  let dontKnow: Bool
  let otherSelected: Bool
  let other: String
  let shortcutRevision: Int?

  static func decode(_ raw: Any) -> Self? {
    guard let body = raw as? [String: Any], let kind = body["kind"] as? String
    else { return nil }
    var keys: Set<String> = ["card", "generation", "revision", "kind", "selected",
                             "dontKnow", "otherSelected", "other"]
    if kind == "submit" { keys.insert("shortcutRevision") }
    guard Set(body.keys) == keys, JSONSerialization.isValidJSONObject(body),
          let data = try? JSONSerialization.data(withJSONObject: body),
          let snapshot = try? JSONDecoder().decode(Self.self, from: data),
          kind != "submit" || (snapshot.shortcutRevision ?? -1) >= 0
    else { return nil }
    return snapshot
  }

  @MainActor func valid(for card: QuestionCard) -> Bool {
    let values = Set(selected)
    guard revision >= 0, values.count == selected.count,
          values.isSubset(of: Set(card.content.options.map(\.value))),
          card.content.multiSelect || values.count + (otherSelected ? 1 : 0) <= 1
    else { return false }
    // A browser radio group cannot clear its selection. Reject forged empty snapshots
    // rather than trying to deselect a single-choice card with its choose-only API.
    if !card.content.multiSelect, values.isEmpty, !dontKnow, !otherSelected,
       !card.draft.selected.isEmpty || card.draft.dontKnow || card.otherSelected { return false }
    switch card.content {
    case .probe: return !otherSelected && other.isEmpty && (!dontKnow || values.isEmpty)
    case .ask: return !dontKnow
    case .recall: return false
    }
  }

  /// Go through the card's existing semantics; it remains the only owner of the draft.
  @MainActor func apply(to card: QuestionCard) {
    if dontKnow {
      card.chooseDontKnow()
      return
    }
    // Other text is retained even when its row is deselected.
    if case .ask = card.content, card.draft.other != other { card.editOther(other) }
    for option in card.content.options {
      if card.draft.selected.contains(option.value) != selected.contains(option.value) {
        card.toggle(option.value)
      }
    }
    if card.otherSelected != otherSelected { card.toggleOther() }
  }
}
