import Foundation

/// What the backend does after the probe concludes. Taken from the saved record's contract,
/// not guessed from the presence of a title or lab.
public enum SessionMode: Sendable, Equatable {
  /// Legacy selected-lab probes: the saved assessment is the end.
  case assessmentOnly
  /// Goal-first learning: a teacher continues planning and teaching.
  case teacher
}
