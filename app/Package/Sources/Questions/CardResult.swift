import Foundation

public enum CardResult: Sendable, Equatable {
  case skipped
  case probe(
    selected: [String], dontKnow: Bool, correct: Bool, correctValues: [String],
    explanation: String, confidence: Int?, thinking: String?
  )
  case recall(answer: String, committed: String, thinking: String?)
  case ask(selected: [String], text: String?, other: String?, thinking: String?)
}
