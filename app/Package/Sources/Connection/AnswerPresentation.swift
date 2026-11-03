import Foundation

public enum AnswerPresentation: Sendable, Equatable {
  case skipped
  case probe(values: [String], dontKnow: Bool, confidence: Int?, correct: Bool, thinking: String?)
  case recall(text: String, thinking: String?)
  case ask(values: [String], text: String?, other: String?, thinking: String?)
}
