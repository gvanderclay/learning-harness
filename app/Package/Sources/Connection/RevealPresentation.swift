import Foundation

public enum RevealPresentation: Sendable, Equatable {
  case none
  case probe(correctValues: [String], explanation: String)
  case recall(committedAnswer: String)
}
