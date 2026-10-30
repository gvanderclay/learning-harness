import Foundation
import Observation
import SpikeAPI

/// One quiz the agent asked, and the learner's answer as it is built (spec §7).
@MainActor
@Observable
public final class QuizCard: Identifiable {
  /// LearnHarness's confidence stops (question-core.ts CONFIDENCE_STOPS); 50 is the resting default.
  public static let confidenceStops = [0, 30, 50, 70, 90, 100]

  public let question: Components.Schemas.QuestionEvent
  public private(set) var selected: Set<String> = []
  public private(set) var dontKnow = false
  /// Index into `confidenceStops`; changes are ignored once the answer is locked.
  public var confidenceIndex: Int {
    get { storedConfidenceIndex }
    set { if !isLocked { storedConfidenceIndex = newValue } }
  }
  /// Changes are ignored once the answer is locked.
  public var thinking: String {
    get { storedThinking }
    set { if !isLocked { storedThinking = newValue } }
  }
  private var storedConfidenceIndex = 2
  private var storedThinking = ""
  /// The explanation is tucked behind "Why" on every answered card (LearnHarness answered-card.tsx).
  public var whyOpen = false
  /// Checks arrive collapsed behind "Check your understanding"; predictions arrive open.
  public var revealed: Bool
  public internal(set) var result: Components.Schemas.AnswerResult?
  public internal(set) var isSubmitting = false
  public internal(set) var error: String?

  public nonisolated var id: String { question.toolCallId }

  public init(question: Components.Schemas.QuestionEvent) {
    self.question = question
    revealed = question.questionType == .predict
  }

  public var isPrediction: Bool { question.questionType == .predict }
  public var confidence: Int { Self.confidenceStops[confidenceIndex] }
  public var isAnswered: Bool { result != nil }
  /// No answer control changes while the answer is being sent or once it is graded.
  public var isLocked: Bool { result != nil || isSubmitting }
  public var canSubmit: Bool {
    result == nil && !isSubmitting && (dontKnow || !selected.isEmpty)
  }

  public func toggle(_ value: String) {
    guard !isLocked else { return }
    dontKnow = false
    if question.multiSelect {
      if selected.contains(value) { selected.remove(value) } else { selected.insert(value) }
    } else {
      selected = [value]
    }
  }

  public func chooseDontKnow() {
    guard !isLocked else { return }
    selected = []
    dontKnow = true
  }

  /// The answer as sent: no options and no confidence on "I don't know"; thinking only when non-empty.
  public var request: Components.Schemas.AnswerRequest {
    let note = thinking.trimmingCharacters(in: .whitespacesAndNewlines)
    return Components.Schemas.AnswerRequest(
      confidence: dontKnow ? nil : confidence,
      dontKnow: dontKnow,
      thinking: note.isEmpty ? nil : note,
      values: dontKnow ? [] : question.options.map(\.value).filter { selected.contains($0) }
    )
  }
}
