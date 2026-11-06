import Foundation

public enum AnswerPresentation: Sendable, Equatable {
  case skipped
  /// `readingThinking` is what the learner wrote while reading the teaching, before a check
  /// was opened. It is a separate saved channel from the answer's own thinking.
  case probe(
    values: [String], dontKnow: Bool, confidence: Int?, correct: Bool, thinking: String?,
    readingThinking: String? = nil
  )
  case recall(text: String, thinking: String?, readingThinking: String? = nil)
  case ask(
    values: [String], text: String?, other: String?, thinking: String?,
    readingThinking: String? = nil
  )
}
