import Foundation

/// The built-course lesson a session is one attempt at. Its presence is the only sign that a
/// conversation is a course lesson rather than typed-goal entry.
public struct SessionLesson: Equatable, Sendable {
  public let course: CourseID
  public let lesson: String
  public let number: String
  public let title: String
  public let goal: String
  public init(course: CourseID, lesson: String, number: String, title: String, goal: String) {
    self.course = course
    self.lesson = lesson
    self.number = number
    self.title = title
    self.goal = goal
  }
}

public struct SessionSnapshot: Sendable {
  public let id: SessionID
  public let lab: String?
  public let title: String?
  public let lesson: SessionLesson?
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
    lesson: SessionLesson? = nil, standing: PlanStanding? = nil,
    queuedSteers: [QueuedSteer] = []
  ) {
    self.queuedSteers = queuedSteers
    self.standing = standing
    self.id = id
    self.lab = lab
    self.title = title
    self.lesson = lesson
    self.revision = revision
    self.history = history
    self.phase = phase
    self.recovery = recovery ?? continuation.map(SessionRecovery.interrupted) ?? .none
  }
  /// `plan`: the probe has concluded and no teacher question has been asked yet.
  /// `teach`: the first tagged teacher question has been saved.
  public enum Phase: Sendable, Comparable { case probe, plan, teach, practice }
}
