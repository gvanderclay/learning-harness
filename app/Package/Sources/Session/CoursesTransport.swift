import Connection

struct CoursesTransport: Sendable {
  var list: @Sendable () async throws -> CourseList
  var page: @Sendable (CourseID) async throws -> CoursePage
  var lesson: @Sendable (CourseID, String) async throws -> CourseLessonDetail
  /// One lesson's protected evidence read. The course page never calls this: only a lesson's
  /// details page asks, so a 200-lesson course makes no per-lesson reads.
  var evidence: @Sendable (CourseID, String) async throws -> CourseEvidence
  var attempt: @Sendable (CourseID, String) async throws -> CourseLessonAttempt

  init(connection: BackendConnection) {
    list = { try await connection.courseList() }
    page = { try await connection.coursePage($0) }
    lesson = { try await connection.courseLesson(course: $0, lesson: $1) }
    evidence = { try await connection.courseEvidence(course: $0, lesson: $1) }
    attempt = { try await connection.attemptCourseLesson(course: $0, lesson: $1) }
  }

  init(
    list: @escaping @Sendable () async throws -> CourseList,
    page: @escaping @Sendable (CourseID) async throws -> CoursePage,
    lesson: @escaping @Sendable (CourseID, String) async throws -> CourseLessonDetail,
    evidence: @escaping @Sendable (CourseID, String) async throws -> CourseEvidence,
    attempt: @escaping @Sendable (CourseID, String) async throws -> CourseLessonAttempt
  ) {
    self.list = list
    self.page = page
    self.lesson = lesson
    self.evidence = evidence
    self.attempt = attempt
  }
}
