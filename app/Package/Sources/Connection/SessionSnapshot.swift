import Foundation

public struct SessionSnapshot: Sendable {
  public let id: SessionID
  public let lab: String?
  public let title: String?
  public let revision: Int
  public let history: [ConversationItem]
  public let phase: Phase
  public let recovery: SessionRecovery
  public var continuation: TurnID? { recovery.continuation }
  public init(
    id: SessionID, lab: String? = nil, revision: Int, history: [ConversationItem], phase: Phase,
    continuation: TurnID?, recovery: SessionRecovery? = nil, title: String? = nil
  ) {
    self.id = id
    self.lab = lab
    self.title = title
    self.revision = revision
    self.history = history
    self.phase = phase
    self.recovery = recovery ?? continuation.map(SessionRecovery.interrupted) ?? .none
  }
  public enum Phase: Sendable { case probe, plan }
}
