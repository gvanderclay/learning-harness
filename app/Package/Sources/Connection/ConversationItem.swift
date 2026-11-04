import Foundation

public enum ConversationItem: Sendable, Equatable {
  case text(id: String, author: Author, text: String, failed: Bool)
  case question(
    id: QuestionID, content: QuestionPresentation, answer: AnswerPresentation?,
    reveal: RevealPresentation?
  )
  case handoff(id: String, assessment: Assessment)
  case interruptedTool(id: String, name: String, text: String)
  public enum Author: Sendable { case learner, tutor }
}
