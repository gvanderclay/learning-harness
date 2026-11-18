import Connection

struct CoursesTransport: Sendable {
  var list: @Sendable () async throws -> CourseList
  var page: @Sendable (CourseID) async throws -> CoursePage
  var lesson: @Sendable (CourseID, String) async throws -> CourseLessonDetail
  /// One lesson's protected evidence read. The course page never calls this: only a lesson's
  /// details page asks, so a 200-lesson course makes no per-lesson reads.
  var evidence: @Sendable (CourseID, String) async throws -> CourseEvidence
  var attempt: @Sendable (CourseID, String, String) async throws -> CourseLessonAttempt
  var claim: @Sendable (CourseID, String, String, Bool, String) async throws -> CourseLessonDetail
  /// Seals the live attempt with the exact revision the learner confirmed.
  var finish: @Sendable (CourseID, String, SessionID, Int) async throws -> CourseAttemptResult
  /// Returns the one immediate successor of a sealed attempt; repeating it replays that id.
  var retake: @Sendable (CourseID, String, SessionID) async throws -> SessionID
  /// Reads one sealed attempt's immutable result, including an older one.
  var result: @Sendable (CourseID, String, SessionID) async throws -> CourseAttemptResult
  var prepareRemoval: @Sendable (CourseID, CourseRemovalAction, String) async throws -> String = {
    _, _, _ in throw ConnectionFailure.invalidResponse
  }
  var remove: @Sendable (CourseID, CourseRemovalAction, String) async throws
    -> CourseRemovalReceipt = { _, _, _ in throw ConnectionFailure.invalidResponse }

  init(connection: BackendConnection) {
    list = { try await connection.courseList() }
    page = { try await connection.coursePage($0) }
    lesson = { try await connection.courseLesson(course: $0, lesson: $1) }
    evidence = { try await connection.courseEvidence(course: $0, lesson: $1) }
    attempt = { try await connection.attemptCourseLesson(
      course: $0, lesson: $1, courseVersion: $2
    ) }
    claim = { try await connection.setCourseLessonClaim(
      course: $0, lesson: $1, build: $2, claimed: $3, courseVersion: $4
    ) }
    finish = { try await connection.finishCourseLesson(
      course: $0, lesson: $1, session: $2, expectedRevision: $3
    ) }
    retake = { try await connection.retakeCourseLesson(course: $0, lesson: $1, session: $2) }
    result = { try await connection.courseAttemptResult(course: $0, lesson: $1, session: $2) }
    prepareRemoval = { try await connection.prepareCourseRemoval(
      course: $0, action: $1, courseVersion: $2
    ) }
    remove = { try await connection.removeCourse(course: $0, action: $1, confirmation: $2) }
  }

  init(
    list: @escaping @Sendable () async throws -> CourseList,
    page: @escaping @Sendable (CourseID) async throws -> CoursePage,
    lesson: @escaping @Sendable (CourseID, String) async throws -> CourseLessonDetail,
    evidence: @escaping @Sendable (CourseID, String) async throws -> CourseEvidence,
    attempt: @escaping @Sendable (CourseID, String, String) async throws -> CourseLessonAttempt,
    finish: @escaping @Sendable (CourseID, String, SessionID, Int) async throws
      -> CourseAttemptResult = { _, _, _, _ in throw ConnectionFailure.invalidResponse },
    retake: @escaping @Sendable (CourseID, String, SessionID) async throws -> SessionID = {
      _, _, _ in throw ConnectionFailure.invalidResponse
    },
    result: @escaping @Sendable (CourseID, String, SessionID) async throws
      -> CourseAttemptResult = { _, _, _ in throw ConnectionFailure.invalidResponse },
    claim: @escaping @Sendable (CourseID, String, String, Bool, String) async throws
      -> CourseLessonDetail = { _, _, _, _, _ in throw ConnectionFailure.invalidResponse }
  ) {
    self.list = list
    self.page = page
    self.lesson = lesson
    self.evidence = evidence
    self.attempt = attempt
    self.claim = claim
    self.finish = finish
    self.retake = retake
    self.result = result
  }
}
