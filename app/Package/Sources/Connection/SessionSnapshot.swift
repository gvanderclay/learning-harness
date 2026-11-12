import Foundation

public struct SessionSnapshot: Sendable {
  public let id: SessionID
  public let lab: String?
  public let title: String?
  public let revision: Int
  public let history: [ConversationItem]
  public let phase: Phase
  public let recovery: SessionRecovery
  public let standing: PlanStanding?
  public let queuedSteers: [QueuedSteer]
  public var continuation: TurnID? { recovery.continuation }
  public init(
    id: SessionID, lab: String? = nil, revision: Int, history: [ConversationItem], phase: Phase,
    continuation: TurnID?, recovery: SessionRecovery? = nil, title: String? = nil,
    standing: PlanStanding? = nil, queuedSteers: [QueuedSteer] = []
  ) {
    self.queuedSteers = queuedSteers
    self.standing = standing
    self.id = id
    self.lab = lab
    self.title = title
    self.revision = revision
    self.history = history
    self.phase = phase
    self.recovery = recovery ?? continuation.map(SessionRecovery.interrupted) ?? .none
  }
  /// `plan`: the probe has concluded and no teacher question has been asked yet.
  /// `teach`: the first tagged teacher question has been saved.
  public enum Phase: Sendable, Comparable { case probe, plan, teach, practice }
}
