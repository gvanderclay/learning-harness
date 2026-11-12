import Foundation

public enum SessionAction: Sendable, Equatable {
  case message(String)
  case answer(QuestionID, LearnerInput)
  case continueInterrupted
  /// Explicitly associate one lab (by catalog ID, never a path) with this learning session.
  case useLab(String)
  case dismissSteer(String)
}
