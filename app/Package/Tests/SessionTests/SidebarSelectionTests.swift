import Connection
import Testing
@testable import Session

/// The window's one selection: a course or a saved session, never both.
struct SidebarSelectionTests {
  private let course = CourseID("tides-5f3a9c21")
  private let session = SessionID("learning_" + String(repeating: "a", count: 32))

  @Test func choosingACourseClearsTheSession() {
    var selection = WindowSelection()
    selection.choose(.session(session))
    #expect(selection.session == session)
    #expect(selection.sidebar == .session(session))
    selection.choose(.course(course))
    #expect(selection.course == course)
    #expect(selection.session == nil, "A course choice clears the saved session")
    #expect(selection.sidebar == .course(course))
  }

  @Test func choosingASessionClearsTheCourseAndItsLesson() {
    var selection = WindowSelection()
    selection.choose(.course(course))
    selection.openLesson("c1-l1")
    #expect(selection.lesson == "c1-l1")
    selection.choose(.session(session))
    #expect(selection.session == session)
    #expect(selection.course == nil, "A session choice clears the course")
    #expect(selection.lesson == nil)
    #expect(selection.sidebar == .session(session))
  }

  @Test func openingALessonKeepsTheCourse() {
    var selection = WindowSelection()
    selection.choose(.course(course))
    selection.openLesson("c1-l1")
    #expect(selection.course == course)
    #expect(selection.lesson == "c1-l1")
    #expect(selection.sidebar == .course(course))
    selection.closeLesson()
    #expect(selection.lesson == nil)
    #expect(selection.course == course)
  }

  @Test func aLessonCannotBeOpenedWithoutACourse() {
    var selection = WindowSelection()
    selection.openLesson("c1-l1")
    #expect(selection.lesson == nil)
    #expect(selection.sidebar == nil)
  }

  @Test func closingTheSessionLeavesNoSelection() {
    var selection = WindowSelection()
    selection.choose(.session(session))
    selection.closeSession()
    #expect(selection.session == nil)
    #expect(selection.sidebar == nil)
  }

  @Test func aCourseLessonKeepsTheCourseSelected() {
    var selection = WindowSelection()
    selection.choose(.course(course))
    selection.openCourseLesson(session)
    #expect(selection.courseLesson == session)
    #expect(selection.course == course, "The lesson's conversation keeps its course selected")
    #expect(selection.session == nil)
    #expect(selection.sidebar == .course(course))
    selection.closeCourseLesson()
    #expect(selection.courseLesson == nil)
    #expect(selection.course == course, "Returning to the course page keeps the course")
    #expect(selection.sidebar == .course(course))
  }

  @Test func choosingASavedSessionLeavesTheCourseLesson() {
    var selection = WindowSelection()
    selection.choose(.course(course))
    selection.openCourseLesson(session)
    let other = SessionID("learning_" + String(repeating: "b", count: 32))
    selection.choose(.session(other))
    #expect(selection.courseLesson == nil)
    #expect(selection.course == nil)
    #expect(selection.sidebar == .session(other))
  }

  @Test func aCourseLessonCannotOpenWithoutACourse() {
    var selection = WindowSelection()
    selection.openCourseLesson(session)
    #expect(selection.courseLesson == nil)
    #expect(selection.sidebar == nil)
  }

  @Test func closingTheCourseClearsItsLesson() {
    var selection = WindowSelection()
    selection.choose(.course(course))
    selection.openLesson("c1-l1")
    selection.closeCourse()
    #expect(selection.course == nil)
    #expect(selection.lesson == nil)
    #expect(selection.sidebar == nil)
  }
}
