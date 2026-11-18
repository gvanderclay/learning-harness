public enum CourseRemovalAction: String, Equatable, Sendable, CaseIterable {
  case reset
  case delete
}

/// A response acknowledged by the backend, not inferred from a missing resource.
public enum CourseRemovalReceipt: Equatable, Sendable {
  case reset(courseVersion: String)
  case deleted
}

/// Only definitive, pre-commit refusals have this type. A server or delivery failure
/// must not be mapped here: the request may already have committed.
public enum CourseRemovalRefusal: Error, Equatable, Sendable {
  case busy
  case staleCourse
  case staleConfirmation
  case referenced
  case unsupportedLayout
  case missing
  case unauthorized
  case invalid
}
