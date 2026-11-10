import Foundation

/// What the backend does after the probe concludes, from the saved record's contract. Only
/// goal-first learning remains: a teacher continues planning and teaching.
public enum SessionMode: Sendable, Equatable {
  case teacher
}
