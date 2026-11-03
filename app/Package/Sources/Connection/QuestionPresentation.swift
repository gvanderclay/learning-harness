import Foundation

public enum QuestionPresentation: Sendable, Equatable {
  case probe(id: QuestionID, text: String, details: String?, choices: [Choice], multiSelect: Bool)
  case recall(id: QuestionID, text: String, details: String?)
  case ask(id: QuestionID, text: String, details: String?, choices: [Choice], multiSelect: Bool)
}
