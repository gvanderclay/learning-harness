import Connection

/// Lesson numbers repeat across courses. Scope asynchronous reads and actions to both IDs.
struct CourseLessonRoute: Hashable, Sendable {
  let course: CourseID
  let lesson: String
}
