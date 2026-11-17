import Connection

/// The sidebar highlights one destination: a course or a saved session. Lessons are opened from
/// the course page and are never sidebar rows.
public enum SidebarSelection: Hashable, Sendable {
  case course(CourseID)
  case session(SessionID)
}

/// The window shows a course page (optionally one lesson's details), a course lesson's
/// conversation, or a saved session. Choosing either destination clears the other, so the
/// sidebar never highlights both; a course lesson's conversation keeps its course selected.
public struct WindowSelection: Equatable, Sendable {
  public private(set) var course: CourseID?
  public private(set) var lesson: String?
  public private(set) var session: SessionID?
  /// The open conversation of one of the course's lessons. The course row stays selected and
  /// the course page is replaced until the learner returns to it.
  public private(set) var courseLesson: SessionID?

  public init() {}

  public var sidebar: SidebarSelection? {
    if let session { return .session(session) }
    if let course { return .course(course) }
    return nil
  }

  public mutating func choose(_ selection: SidebarSelection) {
    switch selection {
    case .course(let id):
      course = id
      lesson = nil
      session = nil
      courseLesson = nil
    case .session(let id):
      session = id
      course = nil
      lesson = nil
      courseLesson = nil
    }
  }

  public mutating func openLesson(_ id: String) {
    guard course != nil else { return }
    lesson = id
  }

  public mutating func closeLesson() { lesson = nil }

  /// Shows a lesson's conversation without leaving the course's sidebar selection.
  public mutating func openCourseLesson(_ session: SessionID) {
    guard course != nil else { return }
    courseLesson = session
    lesson = nil
    self.session = nil
  }

  public mutating func closeCourseLesson() { courseLesson = nil }
  public mutating func closeSession() { session = nil }

  public mutating func closeCourse() {
    course = nil
    lesson = nil
    courseLesson = nil
  }
}
