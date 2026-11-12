import Foundation

public enum ReviewBank {
  public struct Item: Identifiable, Equatable, Sendable {
    public let id: String
    public let sessionID: SessionID
    public let questionID: String
    public let text: String
    public let dueAt: Date
    public let version: Int
    public let isMistake: Bool
    public let reviewCount: Int
    public let suspensionReason: String?
  }
  public struct Pending: Identifiable, Equatable, Sendable {
    public let id: String
    public let itemID: String
    public let version: Int
    public let question: QuestionPresentation
  }
  public struct Inbox: Equatable, Sendable {
    public let items: [Item]
    public let pending: [Pending]
    public init(items: [Item] = [], pending: [Pending] = []) {
      self.items = items
      self.pending = pending
    }
  }
  public enum Command: Equatable, Sendable {
    case enroll(id: String, session: SessionID, question: String)
    case start(id: String, item: String, version: Int)
    case answer(id: String, attempt: String, version: Int, input: LearnerInput)
    case suspend(id: String, item: String, version: Int, reason: String)
  }
  public enum Outcome: Equatable, Sendable {
    case item(Item)
    case pending(Pending)
    case result(attempt: String, item: Item, answer: AnswerPresentation, reveal: RevealPresentation)
  }
}
