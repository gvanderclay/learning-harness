import Foundation

public enum SessionAction: Sendable, Equatable {
  case message(String)
  case answer(QuestionID, LearnerInput)
  case continueInterrupted
}
