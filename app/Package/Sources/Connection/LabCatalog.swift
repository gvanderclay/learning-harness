import Foundation

public struct LabCatalog: Sendable {
  public let storeID: String
  public let mechanics: Mechanics
  public let labs: [Lab]
  public let learningSessions: [SavedSession]
  public let unavailableLearningSessions: Int

  public enum Mechanics: String, Codable, Sendable { case choice, recall }

  /// CreateSession's ASCII pattern and 200-character limit. Discovery may still
  /// list older/unstartable folders so their saved sessions remain accessible.
  public static func isStartableLabID(_ id: String) -> Bool {
    let bytes = Array(id.utf8)
    func alphanumeric(_ byte: UInt8) -> Bool {
      (48...57).contains(byte) || (65...90).contains(byte) || (97...122).contains(byte)
    }
    guard let first = bytes.first, bytes.count <= 200, alphanumeric(first) else { return false }
    return bytes.dropFirst().allSatisfy {
      alphanumeric($0) || $0 == 46 || $0 == 95 || $0 == 45
    }
  }

  public struct Lab: Identifiable, Sendable {
    public let id: String
    public let name: String
    public let goal: String
    public let sessions: [SavedSession]
    public let unavailableSessions: Int
    public init(
      id: String,
      name: String,
      goal: String,
      sessions: [SavedSession],
      unavailableSessions: Int = 0
    ) {
      self.id = id
      self.name = name
      self.goal = goal
      self.sessions = sessions
      self.unavailableSessions = unavailableSessions
    }
  }

  public struct SavedSession: Identifiable, Sendable {
    public let id: SessionID
    public let mechanics: Mechanics
    public let completed: Bool
    public let createdAt: Double
    public let updatedAt: Double
    public let title: String?
    public let revision: Int
    /// What a saved learning session waits for while idle, from the list endpoint. Absent for
    /// legacy probes and for sessions with nothing to answer, continue or retry.
    public let waiting: Waiting?
    public enum Waiting: String, Sendable, Equatable {
      /// An unanswered question.
      case answer
      /// A stopped or interrupted reply, or a teacher start, that only Continue resumes.
      case reply
      /// A failed tutor reply that requires an explicit Retry reply.
      case retry
    }
    public init(
      id: SessionID,
      mechanics: Mechanics,
      completed: Bool,
      createdAt: Double,
      updatedAt: Double,
      title: String? = nil,
      revision: Int = 0,
      waiting: Waiting? = nil
    ) {
      self.id = id
      self.mechanics = mechanics
      self.completed = completed
      self.createdAt = createdAt
      self.updatedAt = updatedAt
      self.title = title
      self.revision = revision
      self.waiting = waiting
    }
  }

  public init(storeID: String, mechanics: Mechanics, labs: [Lab],
              learningSessions: [SavedSession] = [], unavailableLearningSessions: Int = 0) {
    self.storeID = storeID
    self.mechanics = mechanics
    self.labs = labs
    self.learningSessions = learningSessions
    self.unavailableLearningSessions = unavailableLearningSessions
  }
}
