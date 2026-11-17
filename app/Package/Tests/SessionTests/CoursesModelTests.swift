import Connection
import Foundation
import Testing
@testable import Session

@MainActor
struct CoursesModelTests {
  @Test func listLoadsAndAFailureKeepsTheRows() async throws {
    let backend = CoursesBackend()
    await backend.setList(.init(courses: [courseSummary()], unavailable: 1))
    let model = CoursesModel(transport: backend.transport)
    await model.load()
    #expect(model.list?.courses.map(\.id.value) == ["tides-5f3a9c21"])
    #expect(model.list?.unavailable == 1)
    #expect(model.listError == nil)
    await backend.failList(.unavailable("List unavailable."))
    await model.load()
    #expect(model.list?.courses.count == 1, "A failed refresh keeps the rows")
    #expect(model.listError == "List unavailable.")
  }

  @Test func pageFailureShowsTheMessageAndRetryClearsIt() async throws {
    let backend = CoursesBackend()
    await backend.failPage(.unavailable("Course unavailable."))
    let model = CoursesModel(transport: backend.transport)
    await model.loadPage(CourseID("tides-5f3a9c21"))
    #expect(model.page == nil)
    #expect(model.pageError == "Course unavailable.")
    await backend.setPage(coursePage())
    await model.loadPage(CourseID("tides-5f3a9c21"))
    #expect(model.pageError == nil)
    #expect(model.page?.goal == "Understand tides")
  }

  @Test func lessonLoadsAndAFailureOffersRetry() async throws {
    let backend = CoursesBackend()
    await backend.setLesson(courseDetail())
    let model = CoursesModel(transport: backend.transport)
    await model.loadLesson(course: CourseID("tides-5f3a9c21"), lesson: "c1-l1")
    #expect(model.detail?.id == "c1-l1")
    #expect(model.detailError == nil)
    await backend.failLesson(.unavailable("Lesson unavailable."))
    await model.loadLesson(course: CourseID("tides-5f3a9c21"), lesson: "c2-l1")
    #expect(model.detail == nil)
    #expect(model.detailError == "Lesson unavailable.")
    await backend.setLesson(courseDetail(id: "c2-l1"))
    await model.loadLesson(course: CourseID("tides-5f3a9c21"), lesson: "c2-l1")
    #expect(model.detailError == nil)
    #expect(model.detail?.id == "c2-l1")
  }

  @Test func anOlderPageResponseCannotReplaceANewerCourse() async throws {
    let gate = PageGate()
    let model = CoursesModel(transport: .init(
      list: { .init() },
      page: { try await gate.page($0) },
      lesson: { _, _ in throw ConnectionFailure.invalidResponse }
    ))
    let first = Task { await model.loadPage(CourseID("a-00000000")) }
    await gate.wait(for: "a-00000000")
    let second = Task { await model.loadPage(CourseID("b-11111111")) }
    await gate.wait(for: "b-11111111")
    await gate.resume("b-11111111", coursePage(id: "b-11111111"))
    await second.value
    #expect(model.page?.id.value == "b-11111111")
    await gate.resume("a-00000000", coursePage(id: "a-00000000"))
    await first.value
    #expect(model.page?.id.value == "b-11111111", "The stale response finished last but lost")
  }

  @Test func dismissingTheReportIsRememberedPerCourseAndBuildDate() async throws {
    let suite = "CourseReportDismissalTests-\(UUID().uuidString)"
    let defaults = try #require(UserDefaults(suiteName: suite))
    defer { defaults.removePersistentDomain(forName: suite) }
    let backend = CoursesBackend()
    await backend.setPage(coursePage(builtAt: "build-a"))
    let model = CoursesModel(transport: backend.transport,
                             dismissal: CourseReportDismissal(defaults: defaults))
    await model.loadPage(CourseID("tides-5f3a9c21"))
    #expect(!model.reportHidden)
    model.dismissReport()
    #expect(model.reportHidden)

    let reopened = CoursesModel(transport: backend.transport,
                                dismissal: CourseReportDismissal(defaults: defaults))
    await reopened.loadPage(CourseID("tides-5f3a9c21"))
    #expect(reopened.reportHidden, "A relaunch keeps the dismissal for the same build")
    reopened.showReport()
    #expect(!reopened.reportHidden)
    let shown = CoursesModel(transport: backend.transport,
                             dismissal: CourseReportDismissal(defaults: defaults))
    await shown.loadPage(CourseID("tides-5f3a9c21"))
    #expect(!shown.reportHidden, "Build Report clears the stored dismissal")
    shown.dismissReport()

    await backend.setPage(coursePage(builtAt: "build-b"))
    await shown.loadPage(CourseID("tides-5f3a9c21"))
    #expect(!shown.reportHidden, "A new build date shows the report again")
    shown.dismissReport()
    await backend.setPage(coursePage(builtAt: "build-a"))
    await shown.loadPage(CourseID("tides-5f3a9c21"))
    #expect(shown.reportHidden, "The earlier build's dismissal is still remembered")

    await backend.setPage(coursePage(id: "other-12345678", builtAt: "build-a"))
    await shown.loadPage(CourseID("other-12345678"))
    #expect(!shown.reportHidden, "Another course has its own dismissal")
  }
}

private func courseSummary() -> CourseSummary {
  .init(id: CourseID("tides-5f3a9c21"), goal: "Understand tides", lessons: 8, inProgress: 0)
}

private func coursePage(id: String = "tides-5f3a9c21",
                        builtAt: String = "2026-11-17T09:30:00.000Z") -> CoursePage {
  .init(id: CourseID(id), goal: "Understand tides", builtAt: builtAt, lessons: [], milestones: [],
        parts: [], recommended: nil, report: .init())
}

private func courseDetail(id: String = "c1-l1") -> CourseLessonDetail {
  .init(
    id: id, number: "1.1",
    title: .init(text: "The Moon and the ocean", origin: .builder),
    goal: .init(text: "Explain the bulges.", origin: .builder),
    milestone: .init(id: "m1", name: "Explain the causes", origin: .builder),
    part: .init(id: "part-1", name: "The Moon"),
    outcomes: [.init(text: "Describe the bulges.", origin: .builder)],
    goodPerformance: nil,
    lab: .none(reason: "No safe measurement."),
    buildsOn: [], references: [], failedCheck: nil, moved: nil, state: .notStarted
  )
}

private actor CoursesBackend {
  private var listResult: Result<CourseList, ConnectionFailure> = .success(.init())
  private var pageResult: Result<CoursePage, ConnectionFailure> = .success(coursePage())
  private var lessonResult: Result<CourseLessonDetail, ConnectionFailure> =
    .success(courseDetail())

  nonisolated var transport: CoursesTransport {
    CoursesTransport(
      list: { try await self.listResult.get() },
      page: { _ in try await self.pageResult.get() },
      lesson: { _, _ in try await self.lessonResult.get() }
    )
  }

  func setList(_ list: CourseList) { listResult = .success(list) }
  func failList(_ failure: ConnectionFailure) { listResult = .failure(failure) }
  func setPage(_ page: CoursePage) { pageResult = .success(page) }
  func failPage(_ failure: ConnectionFailure) { pageResult = .failure(failure) }
  func setLesson(_ lesson: CourseLessonDetail) { lessonResult = .success(lesson) }
  func failLesson(_ failure: ConnectionFailure) { lessonResult = .failure(failure) }
}

private actor PageGate {
  private var waiters: [String: CheckedContinuation<CoursePage, any Error>] = [:]

  func page(_ id: CourseID) async throws -> CoursePage {
    try await withCheckedThrowingContinuation { waiters[id.value] = $0 }
  }

  func wait(for id: String) async {
    while waiters[id] == nil { await Task.yield() }
  }

  func resume(_ id: String, _ page: CoursePage) {
    waiters.removeValue(forKey: id)?.resume(returning: page)
  }
}
