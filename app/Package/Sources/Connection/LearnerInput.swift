import Foundation

public enum LearnerInput: Sendable, Equatable {
  case skip
  case submit(
    values: [String], dontKnow: Bool, text: String?, other: String?,
    confidence: Int?, thinking: String?, thinkingWhileReading: String?
  )
}
