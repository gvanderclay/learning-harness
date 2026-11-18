import Connection
import Testing
@testable import Session

@MainActor
struct CourseClaimModelTests {
  nonisolated private static let course = CourseID("tides-5f3a9c21")
  nonisolated private static let lesson = "c1-l1"
  nonisolated private static let originalBuild = String(repeating: "a", count: 64)
  private static let rebuilt = String(repeating: "b", count: 64)

  @Test func markAndUndoUseTheSavedDetailAndSurviveReload() async throws {
    let server = ClaimStore(Self.detail())
    let model = makeModel(server)
    await model.loadLesson(course: Self.course, lesson: Self.lesson)
    let first = try #require(model.detail)
    await model.setAlreadyKnown(true, for: first, course: Self.course)
    let claimed = try #require(model.detail)
    #expect(claimed.state == .claimed && claimed.action == .start && claimed.standing == nil)
    #expect(claimed.claimAvailable)
    #expect(model.claimFailure == nil)
    #expect(model.claimRefreshVersion(for: Self.course) == 1)

    await model.setAlreadyKnown(false, for: claimed, course: Self.course)
    #expect(model.detail?.state == .notStarted)
    await model.loadLesson(course: Self.course, lesson: Self.lesson)
    #expect(model.detail?.state == .notStarted)
    #expect(await server.writes.map(\.claimed) == [true, false])
    #expect(await server.writes.map(\.build) == [Self.originalBuild, Self.originalBuild])
  }

  @Test func staleBuildReloadsWithoutWritingOrRetargetingTheClaim() async throws {
    let server = ClaimStore(Self.detail())
    let model = makeModel(server)
    await model.loadLesson(course: Self.course, lesson: Self.lesson)
    let old = try #require(model.detail)
    await server.publish(Self.detail(build: Self.rebuilt))

    await model.setAlreadyKnown(true, for: old, course: Self.course)
    #expect(model.claimFailure == "This course was rebuilt. Reload the lesson.")
    #expect(model.detail?.build == Self.rebuilt)
    #expect(model.detail?.state == .notStarted)
    #expect(await server.writes.map(\.build) == [Self.originalBuild], "No automatic replay")
    #expect(await server.reads == 2, "One recovery read, not polling")

    await model.setAlreadyKnown(true, for: old, course: Self.course)
    #expect(await server.writes.count == 1, "A stale control cannot target the newly read build")
    let fresh = try #require(model.detail)
    await model.setAlreadyKnown(true, for: fresh, course: Self.course)
    #expect(await server.writes.map(\.build) == [Self.originalBuild, Self.rebuilt])
    #expect(model.detail?.state == .claimed)
  }

  @Test(arguments: [true, false])
  func failedMarkOrUndoLeavesSavedStateUnchanged(claiming: Bool) async throws {
    let server = ClaimStore(Self.detail(claimed: !claiming))
    let model = makeModel(server)
    await model.loadLesson(course: Self.course, lesson: Self.lesson)
    let saved = try #require(model.detail)
    await server.failWrite(reloadFails: false)

    await model.setAlreadyKnown(claiming, for: saved, course: Self.course)
    #expect(model.detail == saved)
    #expect(model.claimFailure == "The mark could not be saved.")
    #expect(!model.isMutating)
    #expect(await server.reads == 2)
    #expect(await server.writes.count == 1)
    await model.loadLesson(course: Self.course, lesson: Self.lesson)
    #expect(model.claimFailure == nil)
    #expect(model.detail == saved)
  }

  @Test func aFailedRecoveryReadRequiresReloadBeforeAnotherWrite() async throws {
    let server = ClaimStore(Self.detail())
    let model = makeModel(server)
    await model.loadLesson(course: Self.course, lesson: Self.lesson)
    let saved = try #require(model.detail)
    await server.failWrite(reloadFails: true)

    await model.setAlreadyKnown(true, for: saved, course: Self.course)
    #expect(model.detail == saved, "No optimistic grant appeared")
    #expect(model.detailError == "The store is unavailable.")
    #expect(model.claimFailure == "The mark could not be saved.")
    await model.setAlreadyKnown(true, for: saved, course: Self.course)
    #expect(await server.writes.count == 1, "Reload must establish the current state first")

    await server.recover()
    await model.loadLesson(course: Self.course, lesson: Self.lesson)
    let fresh = try #require(model.detail)
    await model.setAlreadyKnown(true, for: fresh, course: Self.course)
    #expect(model.detail?.state == .claimed)
    #expect(model.claimFailure == nil)
  }

  @Test func aLostReplyShowsTheServerMarkOnlyAfterRead() async throws {
    let server = ClaimStore(Self.detail())
    let model = makeModel(server)
    await model.loadLesson(course: Self.course, lesson: Self.lesson)
    let saved = try #require(model.detail)
    await server.dropReply()
    await model.setAlreadyKnown(true, for: saved, course: Self.course)
    #expect(await server.reads == 2)
    #expect(await server.writes.count == 1)
    #expect(model.detail?.state == .claimed, "The reload found the saved mark")
    #expect(model.claimFailure != nil, "An uncertain write is not silently ignored")
  }

  @Test func aLessonIDInAnotherCourseCannotWriteThisCoursesClaim() async throws {
    let server = ClaimStore(Self.detail())
    let model = makeModel(server)
    await model.loadLesson(course: Self.course, lesson: Self.lesson)
    let shown = try #require(model.detail)
    await model.setAlreadyKnown(true, for: shown, course: .init("coast-12345678"))
    #expect(await server.writes.isEmpty)
    #expect(model.detail?.state == .notStarted)
  }

  private func makeModel(_ server: ClaimStore) -> CoursesModel {
    CoursesModel(transport: .init(
      list: { .init() }, page: { _ in throw ConnectionFailure.invalidResponse },
      lesson: { _, _ in try await server.read() },
      evidence: { _, _ in throw ConnectionFailure.invalidResponse },
      attempt: { _, _, _ in throw ConnectionFailure.invalidResponse },
      claim: { _, _, build, claimed, _ in try await server.write(build, claimed) }
    ))
  }

  nonisolated fileprivate static func detail(
    claimed: Bool = false, build: String = originalBuild
  ) -> CourseLessonDetail {
    .init(
      id: lesson, number: "1.1",
      title: .init(text: "Coastal tides", origin: .source),
      goal: .init(text: "Read a tide table.", origin: .source),
      milestone: .init(id: "m1", name: "Predict tides", origin: .source),
      part: .init(id: "p1", name: "Observations"),
      outcomes: [], goodPerformance: nil, lab: .none(reason: "Observe from shore."),
      buildsOn: [], references: [], failedCheck: nil, moved: nil,
      state: claimed ? .claimed : .notStarted, build: build, claimAvailable: true
    )
  }
}

private actor ClaimStore {
  struct Write: Sendable {
    let build: String
    let claimed: Bool
  }

  private var saved: CourseLessonDetail
  private var failingWrite = false
  private var failingRead = false
  private var lostReply = false
  private(set) var reads = 0
  private(set) var writes: [Write] = []

  init(_ saved: CourseLessonDetail) { self.saved = saved }

  func publish(_ next: CourseLessonDetail) { saved = next }

  func failWrite(reloadFails: Bool) {
    failingWrite = true
    failingRead = reloadFails
  }

  func recover() {
    failingRead = false
    failingWrite = false
  }

  func dropReply() { lostReply = true }

  func read() throws -> CourseLessonDetail {
    reads += 1
    if failingRead { throw ConnectionFailure.unavailable("The store is unavailable.") }
    return saved
  }

  func write(_ build: String, _ claimed: Bool) throws -> CourseLessonDetail {
    writes.append(.init(build: build, claimed: claimed))
    guard build == saved.build else {
      throw ConnectionFailure.conflict("This course was rebuilt. Reload the lesson.")
    }
    if failingWrite { throw ConnectionFailure.unavailable("The mark could not be saved.") }
    saved = CourseClaimModelTests.detail(claimed: claimed, build: build)
    if lostReply { throw ConnectionFailure.invalidResponse }
    return saved
  }
}
