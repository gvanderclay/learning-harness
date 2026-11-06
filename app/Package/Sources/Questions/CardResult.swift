import Foundation

public enum CardResult: Sendable, Equatable {
  case skipped
  case probe(
    selected: [String], dontKnow: Bool, correct: Bool, correctValues: [String],
    explanation: String, confidence: Int?, thinking: String?, readingThinking: String? = nil
  )
  case recall(answer: String, committed: String, thinking: String?, readingThinking: String? = nil)
  case ask(
    selected: [String], text: String?, other: String?, thinking: String?,
    readingThinking: String? = nil
  )

  var readingThinking: String? {
    switch self {
    case .skipped: nil
    case .probe(_, _, _, _, _, _, _, let reading), .recall(_, _, _, let reading),
         .ask(_, _, _, _, let reading): reading
    }
  }
}
