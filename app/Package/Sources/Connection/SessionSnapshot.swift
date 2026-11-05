import Foundation

public struct SessionSnapshot: Sendable {
  public let id: SessionID
  public let lab: String?
  public let revision: Int
  public let history: [ConversationItem]
  public let phase: Phase
  public let continuation: TurnID?
  public init(
    id: SessionID, lab: String? = nil, revision: Int, history: [ConversationItem], phase: Phase,
    continuation: TurnID?
  ) {
    self.id = id
    self.lab = lab
    self.revision = revision
    self.history = history
    self.phase = phase
    self.continuation = continuation
  }
  public enum Phase: Sendable { case probe, plan }
}
