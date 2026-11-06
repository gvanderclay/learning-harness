import Foundation

public enum SessionUpdate: Sendable {
  case restored(SessionSnapshot)
  case started(TurnID)
  case progress(turn: TurnID, message: String, text: String, replace: Bool)
  case writingQuestion(occurrence: String, name: String)
  case saved(revision: Int, item: ConversationItem)
  case question(QuestionPresentation, tag: TeachingTag? = nil)
  case teacherReady(marker: String, assessment: Assessment)
  case failed(message: String)
  case connectionInterrupted(message: String)
  /// `phase` and `standing` are the backend's authoritative reckoning when the run settled.
  case ended(
    revision: Int, continuation: TurnID?, recovery: SessionRecovery = .none,
    phase: SessionSnapshot.Phase? = nil, standing: PlanStanding? = nil
  )
}
