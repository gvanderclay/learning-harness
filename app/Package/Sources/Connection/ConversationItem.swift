import Foundation

public enum ConversationItem: Sendable, Equatable {
  case text(id: String, author: Author, text: String, failed: Bool)
  case question(
    id: QuestionID, content: QuestionPresentation, answer: AnswerPresentation?,
    reveal: RevealPresentation?, tag: TeachingTag? = nil
  )
  case practiceProblem(id: String, statement: String)
  case practiceConclusion(id: String, conclusion: PracticeConclusion)
  case handoff(id: String, assessment: Assessment)
  case plan(id: String, map: LearningMap)
  case labMaterial(id: String, material: LabMaterial)
  case sourceRead(id: String, source: SourceRead)
  case figure(id: String, svg: String, notes: String)
  case interruptedTool(id: String, name: String, text: String)
  public enum Author: Sendable { case learner, tutor }
}
