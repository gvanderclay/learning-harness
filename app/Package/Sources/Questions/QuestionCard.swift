import Foundation
import Observation

@MainActor @Observable
public final class QuestionCard: Identifiable {
  public let id: CardID
  public let content: CardContent
  public let role: CardRole
  public private(set) var result: CardResult?
  /// Window memory only: a reopened session shows an unanswered check collapsed again.
  public private(set) var revealed = false
  public var draft = CardDraft()
  public private(set) var submissionPending = false
  public var error: String?
  public var explanationExpanded = false
  private(set) var otherSelected = false
  static let confidenceStops = [0, 30, 50, 70, 90, 100]

  public init(id: CardID, content: CardContent, restored: CardResult?, role: CardRole = .none) {
    self.id = id
    self.content = content
    self.role = role
    self.result = restored
  }

  /// An unanswered check starts collapsed so the learner can finish reading first.
  public var needsReveal: Bool { role == .check && result == nil && !revealed }

  public func reveal() { revealed = true }

  public var canSubmit: Bool {
    guard result == nil, !submissionPending else { return false }
    switch content {
    case .probe: return draft.dontKnow || !draft.selected.isEmpty
    case .recall: return cleaned(draft.text) != nil
    case .ask(_, _, let options, _):
      return options.isEmpty
        ? cleaned(draft.text) != nil
        : !draft.selected.isEmpty || (otherSelected && cleaned(draft.other) != nil)
    }
  }

  var confidencePosition: Double {
    get { Double(min(5, max(0, draft.confidenceIndex))) }
    set { draft.confidenceIndex = min(5, max(0, Int(newValue.rounded()))) }
  }

  public func submission() -> CardSubmission {
    var confidence: Int?
    var text: String?
    var other: String?
    var dontKnow = false
    switch content {
    case .probe:
      dontKnow = draft.dontKnow
      if !dontKnow { confidence = Self.confidenceStops[Int(confidencePosition)] }
    case .recall:
      text = cleaned(draft.text)
    case .ask(_, _, let options, _):
      if options.isEmpty { text = cleaned(draft.text) }
      if otherSelected { other = cleaned(draft.other) }
    }
    return .answer(
      values: content.options.filter { draft.selected.contains($0.value) }.map(\.value),
      dontKnow: dontKnow, text: text, other: other, confidence: confidence,
      thinking: cleaned(draft.thinking), thinkingWhileReading: cleaned(draft.thinkingWhileReading)
    )
  }

  public func toggle(_ option: String) {
    guard result == nil, !submissionPending, content.options.contains(where: { $0.value == option })
    else { return }
    draft.dontKnow = false
    if content.multiSelect {
      if !draft.selected.insert(option).inserted { draft.selected.remove(option) }
    } else {
      draft.selected = [option]
      otherSelected = false
    }
  }

  public func chooseDontKnow() {
    guard case .probe = content, result == nil, !submissionPending else { return }
    draft.selected = []
    draft.dontKnow = true
  }

  public func toggleOther() {
    guard case .ask = content, result == nil, !submissionPending else { return }
    if content.multiSelect {
      otherSelected.toggle()
    } else {
      draft.selected = []
      otherSelected = true
    }
  }

  /// Typing in the inline Other field selects its row, as upstream
  /// (`components/question-dock.tsx` 701–706): displacing in single select, beside the
  /// options in multi select. Typing again never deselects it.
  public func editOther(_ text: String) {
    draft.other = text
    if !otherSelected { toggleOther() }
  }

  public func markSubmitting() {
    submissionPending = true
    error = nil
  }
  public func submissionFailed(_ message: String) {
    submissionPending = false
    error = message
  }

  public func restore(_ result: CardResult?) {
    self.result = result
    if result != nil {
      submissionPending = false
      error = nil
    }
  }

  private func cleaned(_ text: String) -> String? {
    let value = text.trimmingCharacters(in: .whitespacesAndNewlines)
    return value.isEmpty ? nil : value
  }
}
