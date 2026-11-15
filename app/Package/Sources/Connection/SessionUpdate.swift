import Foundation

public enum SessionUpdate: Sendable {
  case deleted
  case restored(SessionSnapshot)
  case started(TurnID)
  case progress(turn: TurnID, message: String, text: String, replace: Bool)
  case writingQuestion(occurrence: String, name: String)
  case toolEnded(turn: TurnID, occurrence: String, message: String, failed: Bool)
  case saved(revision: Int, item: ConversationItem)
  case queuedSteers(revision: Int, steers: [QueuedSteer])
  case question(QuestionPresentation, tag: TeachingTag? = nil)
  case failed(message: String)
  case connectionInterrupted(message: String)
  /// `phase` and `standing` are the backend's authoritative reckoning when the run settled.
  case ended(
    revision: Int, continuation: TurnID?, recovery: SessionRecovery = .none,
    phase: SessionSnapshot.Phase? = nil, standing: PlanStanding? = nil
  )
}
