import Connection
import Foundation
import Testing
@testable import Session

/// Uses the single-use target allocated by the --test faux launcher. This suite
/// has no fallback course or filesystem path and won't mutate a normal faux launch.
@MainActor
struct CourseRemovalLiveBackendTests {
  @Test(
    .enabled(if: ProcessInfo.processInfo.environment["LH_SWIFT_INTEGRATION"] == "1"),
    .timeLimit(.minutes(2))
  )
  func scratchCoursesCancelRefuseResetAndDeleteThroughTheGeneratedClient() async throws {
    let environment = ProcessInfo.processInfo.environment
    let address = try #require(BackendAddress(environment: environment))
    let course = CourseID(try #require(environment["LH_COURSE_REMOVAL_TARGET"]))
    let sibling = CourseID(try #require(environment["LH_COURSE_REMOVAL_SIBLING"]))
    let fixtureSuffix = try #require(
      course.value.wholeMatch(of: /reset-delete-fixture-([0-9a-f]{8})/)
    )
    try #require(sibling.value == "removal-sibling-fixture-\(fixtureSuffix.1)")
    let shared = CourseID("tides-5f3a9c21")

    let connection = BackendConnection(address: address)
    let other = BackendConnection(address: address)
    try await connection.awaitReadiness()
    let initial = try await connection.coursePage(course)
    let neighbor = try await other.coursePage(sibling)
    try #require(initial.goal == "Observe coastal change")
    try #require(neighbor.goal == "Compare coastal observations")
    let first = try #require(initial.recommended)
    let second = try #require(initial.lessons.first { $0.id != first }).id
    let siblingLesson = try #require(neighbor.recommended)
    let siblingBefore = try await other.courseLesson(course: sibling, lesson: siblingLesson)
    let siblingClaim = try await other.setCourseLessonClaim(
      course: sibling, lesson: siblingLesson, build: siblingBefore.build,
      claimed: true, courseVersion: siblingBefore.courseVersion)
    try #require(siblingClaim.state == .claimed)

    let standalone = try await connection.createLearning(recall: false, createID: UUID())
    let standaloneBefore = try await connection.open(standalone)
    let unrelatedSession = SessionModel(connection: other)
    try await unrelatedSession.open(standalone)
    defer { unrelatedSession.close() }
    try #require(unrelatedSession.isConnected)

    let firstAttempt = try await start(first, in: initial, using: connection)
    let live = try await connection.courseLesson(course: course, lesson: first)
    let sealed = try await connection.finishCourseLesson(
      course: course, lesson: first, session: firstAttempt,
      expectedRevision: #require(live.revision))
    let oldSession = try await connection.retakeCourseLesson(
      course: course, lesson: first, session: sealed.session)
    try await waitUntilIdle(oldSession, using: connection)
    let watchingOldAttempt = SessionModel(connection: other)
    var memory = LabEntryMemory()
    let entry = LabEntryModel(transport: .init(connection: other),
                              persistence: .init(read: { _ in memory }, write: { memory = $1 }),
                              session: watchingOldAttempt)
    defer { watchingOldAttempt.close() }
    await entry.load(automaticallyRecoverStart: false)
    await entry.openCourseLesson(oldSession)
    try #require(entry.openSessionID == oldSession && watchingOldAttempt.isConnected)

    var transport = CoursesTransport(connection: connection)
    let actualRemove = transport.remove
    let mutations = RemovalReplies()
    transport.remove = { id, action, proof in
      // Even a broken model/test must never submit against the shared or sibling course.
      guard id == course else { throw ConnectionFailure.invalidResponse }
      let loseReply = await mutations.submitted(action)
      let result = try await actualRemove(id, action, proof)
      if loseReply { throw URLError(.networkConnectionLost) }
      return result
    }
    let model = CoursesModel(transport: transport)
    var selection = WindowSelection()
    selection.choose(.course(course))
    await model.load()
    await model.loadPage(course)
    await model.loadLesson(course: course, lesson: first)
    await model.loadEvidence(course: course, lesson: first, session: oldSession)
    await model.loadResult(course: course, lesson: first, session: firstAttempt)
    try #require(model.result(for: firstAttempt) != nil)

    for command in CourseRemovalAction.allCases {
      await model.prepareCourseRemoval(command, for: course)
      let cancelled = try #require(model.removalPrompt)
      #expect(cancelled.action == command)
      model.cancelCourseRemoval()
      #expect(!model.authorizeCourseRemoval(cancelled))
      await model.applyCourseRemoval()
      #expect(await mutations.actions.isEmpty)
      #expect(try await connection.open(oldSession).id == oldSession)
    }

    // The old prompt can't authorize progress the learner didn't agree to remove.
    await model.prepareCourseRemoval(.reset, for: course)
    let stale = try #require(model.removalPrompt)
    let otherLesson = try await other.courseLesson(course: course, lesson: second)
    let changed = try await other.setCourseLessonClaim(
      course: course, lesson: second, build: otherLesson.build, claimed: true,
      courseVersion: otherLesson.courseVersion)
    try #require(changed.state == .claimed)
    try #require(model.authorizeCourseRemoval(stale))
    await model.applyCourseRemoval()
    #expect(model.removalResolution?.receipt == nil)
    #expect(model.removalNotice?.contains("progress changed") == true)
    #expect(try await connection.open(oldSession).id == oldSession)
    #expect(try await connection.courseLesson(course: course, lesson: second).state == .claimed)

    await model.prepareCourseRemoval(.reset, for: course)
    try #require(model.authorizeCourseRemoval(#require(model.removalPrompt)))
    await model.applyCourseRemoval()
    let reset = try #require(model.removalResolution)
    let clean = try #require(model.page)
    #expect(reset.receipt == .reset(courseVersion: clean.courseVersion))
    selection.applyCourseRemoval(reset)
    #expect(selection.sidebar == .course(course))
    #expect(clean.goal == initial.goal && clean.builtAt == initial.builtAt)
    #expect(clean.milestones.map(\.sentences) == initial.milestones.map(\.sentences))
    #expect(clean.report == initial.report)
    #expect(clean.courseVersion != initial.courseVersion)
    #expect(clean.recommended == first && clean.needsLook.isEmpty)
    #expect(clean.lessons.allSatisfy { $0.state == .notStarted && $0.session == nil })
    #expect(model.list?.courses.first { $0.id == course }?.inProgress == 0)
    #expect(model.detail == nil && model.evidence == nil && model.result(for: firstAttempt) == nil)
    await model.loadLesson(course: course, lesson: first)
    #expect(model.detail?.results.isEmpty == true && model.detail?.session == nil)
    try await waitForDeleted(oldSession, window: watchingOldAttempt)
    #expect(!entry.showingSession && watchingOldAttempt.entries.isEmpty && !watchingOldAttempt
      .isRunning)
    try await expectMissing { try await connection.open(oldSession) }
    try await expectMissing { try await connection.open(firstAttempt) }

    // An old window's Start must refuse rather than silently creating history in the empty
    // course; reopening the course and deliberately starting uses a new session identity.
    let staleStart = try await connection.attemptCourseLesson(
      course: course, lesson: first, courseVersion: initial.courseVersion)
    guard case .refused = staleStart else {
      Issue.record("A stale Start must be refused")
      return
    }
    let newAttempt = try await start(first, in: clean, using: connection)
    #expect(newAttempt != oldSession && newAttempt != firstAttempt)

    // Lose a genuine successful reset reply after the production generated client got it.
    // The model can only read; it must not replay the write or adopt a changed version.
    await mutations.loseNextSuccessfulReply()
    await model.loadPage(course)
    await model.prepareCourseRemoval(.reset, for: course)
    try #require(model.authorizeCourseRemoval(#require(model.removalPrompt)))
    await model.applyCourseRemoval()
    let ambiguous = try #require(model.removalResolution)
    selection.applyCourseRemoval(ambiguous)
    #expect(ambiguous.receipt == nil)
    #expect(selection.sidebar == nil && model.page == nil)
    #expect(model.removalNotice?.contains("No request was repeated") == true)
    await model.reloadAfterCourseRemoval()
    #expect(await mutations.actions == [.reset, .reset, .reset])
    try await expectMissing { try await other.open(newAttempt) }

    // Open the verified new publication explicitly before Delete.
    selection.choose(.course(course))
    await model.loadPage(course)
    await model.prepareCourseRemoval(.delete, for: course)
    try #require(model.authorizeCourseRemoval(#require(model.removalPrompt)))
    await model.applyCourseRemoval()
    let deleted = try #require(model.removalResolution)
    selection.applyCourseRemoval(deleted)
    #expect(deleted.receipt == .deleted)
    #expect(selection.sidebar == nil && model.detail == nil && model.page == nil)
    #expect(model.list?.courses.contains { $0.id == course } == false)
    #expect(model.list?.courses.contains { $0.id == shared } == true)
    #expect(await mutations.actions == [.reset, .reset, .reset, .delete])
    try await expectMissing { try await other.coursePage(course) }
    #expect(try await connection
      .courseLesson(course: sibling, lesson: siblingLesson) == siblingClaim)
    let standaloneAfter = try await connection.open(standalone)
    #expect(standaloneAfter.revision == standaloneBefore.revision)
    #expect(standaloneAfter.history == standaloneBefore.history)
    #expect(unrelatedSession.sessionID == standalone && unrelatedSession.isConnected)
  }

  private func expectMissing<Value: Sendable>(
    _ read: () async throws -> Value
  ) async throws {
    do {
      _ = try await read()
      Issue.record("The old resource is still readable")
    } catch ConnectionFailure.missing {}
  }

  private func start(
    _ lesson: String, in page: CoursePage, using connection: BackendConnection
  ) async throws -> SessionID {
    let attempt = try await connection.attemptCourseLesson(
      course: page.id, lesson: lesson, courseVersion: page.courseVersion)
    guard case .opened(let session) = attempt else { throw ConnectionFailure.invalidResponse }
    try await waitUntilIdle(session, using: connection)
    return session
  }

  private func waitUntilIdle(_ id: SessionID, using connection: BackendConnection) async throws {
    let feed = try await connection.watch(id)
    for try await event in feed {
      if case .ended = event { return }
    }
    throw ConnectionFailure.invalidResponse
  }

  private func waitForDeleted(_ id: SessionID, window: SessionModel) async throws {
    let deadline = ContinuousClock.now + .seconds(8)
    while window.deletedSessionID != id && ContinuousClock.now < deadline {
      try await Task.sleep(for: .milliseconds(10))
    }
    try #require(window.deletedSessionID == id)
  }
}

private actor RemovalReplies {
  private(set) var actions: [CourseRemovalAction] = []
  private var lose = false

  func loseNextSuccessfulReply() { lose = true }

  func submitted(_ action: CourseRemovalAction) -> Bool {
    actions.append(action)
    defer { lose = false }
    return lose
  }
}
