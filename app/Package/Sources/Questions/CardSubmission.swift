import Foundation

public enum CardSubmission: Sendable, Equatable {
  case skip
  case answer(
    values: [String], dontKnow: Bool, text: String?, other: String?,
    confidence: Int?, thinking: String?, thinkingWhileReading: String?
  )
}
