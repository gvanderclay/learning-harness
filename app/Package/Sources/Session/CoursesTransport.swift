import Connection

struct CoursesTransport: Sendable {
  var list: @Sendable () async throws -> CourseList
  var page: @Sendable (CourseID) async throws -> CoursePage
  var lesson: @Sendable (CourseID, String) async throws -> CourseLessonDetail

  init(connection: BackendConnection) {
    list = { try await connection.courseList() }
    page = { try await connection.coursePage($0) }
    lesson = { try await connection.courseLesson(course: $0, lesson: $1) }
  }

  init(
    list: @escaping @Sendable () async throws -> CourseList,
    page: @escaping @Sendable (CourseID) async throws -> CoursePage,
    lesson: @escaping @Sendable (CourseID, String) async throws -> CourseLessonDetail
  ) {
    self.list = list
    self.page = page
    self.lesson = lesson
  }
}
