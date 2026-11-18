import Connection
import Foundation
import Testing
@testable import Session

private let attemptCourse = CourseID("tides-5f3a9c21")
private let attemptLesson = "c1-l1"
private let liveSession = SessionID("learning_" + String(repeating: "a", count: 32))
private let successorSession = SessionID("learning_" + String(repeating: "b", count: 32))

@MainActor
struct CourseAttemptModelTests {
  @Test func finishCachesTheImmutableResultAndReloadsTheLesson() async throws {
    let backend = AttemptBackend()
    let result = Self.result()
    await backend.setFinish(.success(result))
    await backend.setLesson(Self.detail(state: .finishedWithGaps, revision: nil,
                                        results: [Self.summary()]))
    let model = CoursesModel(transport: backend.transport)
    await model.finish(attemptLesson, course: attemptCourse, session: liveSession,
                       expectedRevision: 7)
    #expect(model.finishFailure == nil)
    #expect(!model.isFinishing)
    #expect(model.result(for: liveSession) == result)
    #expect(model.detail?.state == .finishedWithGaps)
    #expect(await backend.finishCalls.map(\.revision) == [7])
    #expect(await backend.retakeCalls.isEmpty, "Finish never starts a retake")
  }

  @Test func aSecondFinishClickWhileTheFirstIsUnfinishedDoesNothing() async throws {
    let gate = FinishGate()
    let model = CoursesModel(transport: .init(
      list: { .init() },
      page: { _ in Self.page() },
      lesson: { _, _ in Self.detail(state: .finishedWithGaps, revision: nil,
                                    results: [Self.summary()]) },
      evidence: { _, _ in throw ConnectionFailure.missing },
      attempt: { _, _, _ in throw ConnectionFailure.invalidResponse },
      finish: { _, _, _, revision in try await gate.finish(revision) }
    ))
    let first = Task {
      await model.finish(attemptLesson, course: attemptCourse, session: liveSession,
                         expectedRevision: 7)
    }
    await gate.waitForRequest()
    #expect(model.isFinishing)
    await model.finish(attemptLesson, course: attemptCourse, session: liveSession,
                       expectedRevision: 7)
    await gate.resume(Self.result())
    await first.value
    #expect(await gate.calls == [7], "A second click never sends a second finish")
    #expect(model.result(for: liveSession) != nil)
  }

  @Test func retryAfterANetworkFailureRepeatsTheSameSessionAndRevision() async throws {
    let backend = AttemptBackend()
    await backend.setFinish(.failure(ConnectionFailure.unavailable("The backend is restarting.")))
    let model = CoursesModel(transport: backend.transport)
    await model.finish(attemptLesson, course: attemptCourse, session: liveSession,
                       expectedRevision: 7)
    #expect(model.finishFailure?.recovery == .retry)
    #expect(model.finishFailure?.message == "The backend is restarting.")

    await backend.setFinish(.success(Self.result()))
    await backend.setLesson(Self.detail(state: .finishedWithGaps, revision: nil,
                                        results: [Self.summary()]))
    await model.retryFinish()
    #expect(model.finishFailure == nil)
    #expect(await backend.finishCalls.map(\.revision) == [7, 7],
            "Retry must not adopt a newer revision")
    #expect(model.result(for: liveSession) != nil)
  }

  @Test func aStaleAttemptReloadsAndRequiresAFreshConfirmation() async throws {
    let backend = AttemptBackend()
    await backend.setFinish(.failure(CourseAttemptConflict(
      code: .staleAttempt, message: "The attempt changed before it could finish."
    )))
    await backend.setLesson(Self.detail(state: .inProgress, revision: 8))
    let model = CoursesModel(transport: backend.transport)
    await model.finish(attemptLesson, course: attemptCourse, session: liveSession,
                       expectedRevision: 7)
    #expect(model.finishFailure?.recovery == .dismiss)
    #expect(model.detail?.revision == 8, "The page reloads to the newer saved attempt")
    #expect(model.result(for: liveSession) == nil, "A stale request is never shown as finished")

    await model.retryFinish()
    #expect(await backend.finishCalls.map(\.revision) == [7],
            "A stale conflict is never retried with the newer revision automatically")

    await backend.setFinish(.success(Self.result()))
    await backend.setLesson(Self.detail(state: .finishedWithGaps, revision: nil,
                                        results: [Self.summary()]))
    await model.finish(attemptLesson, course: attemptCourse, session: liveSession,
                       expectedRevision: 8)
    #expect(await backend.finishCalls.map(\.revision) == [7, 8],
            "The learner confirms the changed attempt with its new revision")
  }

  @Test func anAlreadyFinishedAttemptReloadsToItsResultInsteadOfFinishingAgain() async throws {
    let backend = AttemptBackend()
    await backend.setFinish(.failure(CourseAttemptConflict(
      code: .finishedAttempt, message: "This attempt is already finished."
    )))
    await backend.setLesson(Self.detail(state: .finishedWithGaps, revision: nil,
                                        results: [Self.summary()]))
    let model = CoursesModel(transport: backend.transport)
    await model.finish(attemptLesson, course: attemptCourse, session: liveSession,
                       expectedRevision: 7)
    #expect(model.finishFailure?.message == "This attempt is already finished.")
    #expect(model.detail?.state == .finishedWithGaps)
    #expect(model.result(for: liveSession) == nil,
            "The result is read by the page, not invented by the conflict")
    await model.retryFinish()
    #expect(await backend.finishCalls.count == 1)
  }

  @Test func aBusyAttemptKeepsTheSameIntentForRetry() async throws {
    let backend = AttemptBackend()
    await backend.setFinish(.failure(CourseAttemptConflict(
      code: .busy, message: "The tutor is still working."
    )))
    let model = CoursesModel(transport: backend.transport)
    await model.finish(attemptLesson, course: attemptCourse, session: liveSession,
                       expectedRevision: 7)
    #expect(model.finishFailure?.recovery == .retry)
    await backend.setFinish(.success(Self.result()))
    await backend.setLesson(Self.detail(state: .finishedWithGaps, revision: nil,
                                        results: [Self.summary()]))
    await model.retryFinish()
    #expect(await backend.finishCalls.map(\.revision) == [7, 7])
    #expect(model.result(for: liveSession) != nil)
  }

  @Test func readingAFinishedLessonNeverStartsARetake() async throws {
    let backend = AttemptBackend()
    await backend.setLesson(Self.detail(
      state: .finishedWithGaps, revision: nil, results: [Self.summary()]
    ))
    await backend.setResult(.success(Self.result()))
    let model = CoursesModel(transport: backend.transport)
    await model.loadLesson(course: attemptCourse, lesson: attemptLesson)
    await model.loadResult(course: attemptCourse, lesson: attemptLesson, session: liveSession)
    #expect(model.result(for: liveSession) == Self.result())
    #expect(model.retakeFailure == nil)
    #expect(await backend.retakeCalls.isEmpty,
            "Opening or reading a finished lesson never starts another attempt")
  }

  @Test func aFailedResultReadKeepsTheFinishedLessonAndOffersRetry() async throws {
    let backend = AttemptBackend()
    await backend.setLesson(Self.detail(
      state: .finishedWithGaps, revision: nil, results: [Self.summary()]
    ))
    await backend.setResult(.failure(ConnectionFailure.unavailable("The backend is restarting.")))
    let model = CoursesModel(transport: backend.transport)
    await model.loadLesson(course: attemptCourse, lesson: attemptLesson)
    await model.loadResult(course: attemptCourse, lesson: attemptLesson, session: liveSession)
    #expect(model.detail?.state == .finishedWithGaps)
    #expect(model.result(for: liveSession) == nil)
    #expect(model.resultError(liveSession) == "The backend is restarting.")
    #expect(!model.isLoadingResult(liveSession))
  }

  @Test func retakeStartsOneSuccessorAndOpensItOnce() async throws {
    let backend = AttemptBackend()
    await backend.setRetake(.success(successorSession))
    await backend.setLesson(Self.detail(state: .inProgress, session: successorSession,
                                        revision: 1))
    let model = CoursesModel(transport: backend.transport)
    let opened = OpenLog()
    await model.retake(attemptLesson, course: attemptCourse, predecessor: liveSession) { id in
      await opened.record(id)
      return true
    }
    #expect(model.retakeFailure == nil)
    #expect(await backend.retakeCalls == [liveSession])
    #expect(await opened.ids == [successorSession])
    #expect(model.detail?.session == successorSession)
  }

  @Test func aSecondRetakeClickWhileTheFirstIsUnfinishedSendsOneRequest() async throws {
    let gate = RetakeGate()
    let model = CoursesModel(transport: .init(
      list: { .init() },
      page: { _ in Self.page() },
      lesson: { _, _ in Self.detail(state: .inProgress, session: successorSession, revision: 1) },
      evidence: { _, _ in throw ConnectionFailure.missing },
      attempt: { _, _, _ in throw ConnectionFailure.invalidResponse },
      retake: { _, _, predecessor in try await gate.retake(predecessor) }
    ))
    let first = Task {
      await model.retake(attemptLesson, course: attemptCourse, predecessor: liveSession) { _ in
        true
      }
    }
    await gate.waitForRequest()
    #expect(model.isRetaking)
    await model.retake(attemptLesson, course: attemptCourse, predecessor: liveSession) { _ in
      true
    }
    await gate.resume(successorSession)
    await first.value
    #expect(await gate.calls == [liveSession])
  }

  @Test func aFailedOpenRetriesTheOpenWithoutStartingASecondRetake() async throws {
    let backend = AttemptBackend()
    await backend.setRetake(.success(successorSession))
    let model = CoursesModel(transport: backend.transport)
    let opened = OpenLog()
    await model.retake(attemptLesson, course: attemptCourse, predecessor: liveSession) { id in
      await opened.record(id)
      return false
    }
    #expect(model.retakeFailure?.recovery == .retry)
    #expect(model.retakeFailure?
      .message == "The new attempt started, but could not be opened. Retry to open it.")

    await model.retake(attemptLesson, course: attemptCourse, predecessor: liveSession) { id in
      await opened.record(id)
      return true
    }
    #expect(await backend.retakeCalls == [liveSession], "The successor id is replayed locally")
    #expect(await opened.ids == [successorSession, successorSession])
    #expect(model.retakeFailure == nil)
  }

  @Test func aStaleRetakeKeepsItsMessageWhenReloadFindsANonTerminalLesson() async throws {
    let backend = AttemptBackend()
    await backend.setRetake(.failure(CourseAttemptConflict(
      code: .staleAttempt, message: "This lesson changed before Take Again could start."
    )))
    await backend.setLesson(Self.detail(state: .notStarted, session: nil, revision: nil))
    let model = CoursesModel(transport: backend.transport)
    await model.retake(attemptLesson, course: attemptCourse, predecessor: liveSession) { _ in true }
    #expect(model.detail?.state == .notStarted)
    #expect(model.retakeFailure?.message == "This lesson changed before Take Again could start.")
    #expect(model.retakeFailure?.recovery == .dismiss,
            "The reloaded lesson stays on screen with a dismissable plain message")
  }

  @Test func aRetakeNetworkFailureRetriesTheSamePredecessor() async throws {
    let backend = AttemptBackend()
    await backend.setRetake(.failure(ConnectionFailure.unavailable("The backend is restarting.")))
    let model = CoursesModel(transport: backend.transport)
    await model.retake(attemptLesson, course: attemptCourse, predecessor: liveSession) { _ in true }
    #expect(model.retakeFailure?.recovery == .retry)

    await backend.setRetake(.success(successorSession))
    await model.retake(attemptLesson, course: attemptCourse, predecessor: liveSession) { _ in true }
    #expect(await backend.retakeCalls == [liveSession, liveSession])
    #expect(model.retakeFailure == nil)
  }

  @Test func resultResponsesAreKeyedByTheirOwnSession() async throws {
    let gate = ResultGate()
    let other = SessionID("learning_" + String(repeating: "c", count: 32))
    let model = CoursesModel(transport: .init(
      list: { .init() },
      page: { _ in Self.page() },
      lesson: { _, _ in Self.detail(state: .finishedWithGaps, revision: nil,
                                    results: [Self.summary()]) },
      evidence: { _, _ in throw ConnectionFailure.missing },
      attempt: { _, _, _ in throw ConnectionFailure.invalidResponse },
      result: { _, _, session in try await gate.result(session) }
    ))
    let first = Task {
      await model.loadResult(course: attemptCourse, lesson: attemptLesson, session: liveSession)
    }
    await gate.wait(for: liveSession)
    let second = Task {
      await model.loadResult(course: attemptCourse, lesson: attemptLesson, session: other)
    }
    await gate.wait(for: other)
    await gate.resume(other, Self.result(session: other))
    await second.value
    await gate.resume(liveSession, Self.result())
    await first.value
    #expect(model.result(for: liveSession) == Self.result())
    #expect(model.result(for: other)?.session == other)
    #expect(!model.isLoadingResult(liveSession))
    #expect(!model.isLoadingResult(other))
  }

  @Test func aResultFromAnEarlierLessonIsDiscardedAfterSwitching() async throws {
    let gate = ResultGate()
    let model = CoursesModel(transport: .init(
      list: { .init() },
      page: { _ in Self.page() },
      lesson: { _, lesson in
        Self.detail(id: lesson, state: .finishedWithGaps, revision: nil,
                    results: [Self.summary()])
      },
      evidence: { _, _ in throw ConnectionFailure.missing },
      attempt: { _, _, _ in throw ConnectionFailure.invalidResponse },
      result: { _, _, session in try await gate.result(session) }
    ))
    let old = Task {
      await model.loadResult(course: attemptCourse, lesson: attemptLesson, session: liveSession)
    }
    await gate.wait(for: liveSession)
    await model.loadLesson(course: attemptCourse, lesson: "c2-l1")
    await gate.resume(liveSession, Self.result())
    await old.value
    #expect(model.result(for: liveSession) == nil,
            "A late result for a lesson no longer on screen is not cached")
  }

  @Test func missingRevisionNeverSendsFinish() async throws {
    let backend = AttemptBackend()
    let model = CoursesModel(transport: backend.transport)
    await model.finish(attemptLesson, course: attemptCourse, session: liveSession,
                       expectedRevision: 0)
    #expect(model.finishFailure?.recovery == .reloadLesson)
    #expect(await backend.finishCalls.isEmpty)
  }
}

private actor FinishGate {
  private var waiting: CheckedContinuation<CourseAttemptResult, any Error>?
  private(set) var calls: [Int] = []

  func finish(_ revision: Int) async throws -> CourseAttemptResult {
    calls.append(revision)
    return try await withCheckedThrowingContinuation { waiting = $0 }
  }

  func waitForRequest() async {
    while waiting == nil { await Task.yield() }
  }

  func resume(_ result: CourseAttemptResult) {
    waiting?.resume(returning: result)
    waiting = nil
  }
}

private actor RetakeGate {
  private var waiting: CheckedContinuation<SessionID, any Error>?
  private(set) var calls: [SessionID] = []

  func retake(_ predecessor: SessionID) async throws -> SessionID {
    calls.append(predecessor)
    return try await withCheckedThrowingContinuation { waiting = $0 }
  }

  func waitForRequest() async {
    while waiting == nil { await Task.yield() }
  }

  func resume(_ successor: SessionID) {
    waiting?.resume(returning: successor)
    waiting = nil
  }
}

private actor ResultGate {
  private var waiters: [SessionID: CheckedContinuation<CourseAttemptResult, any Error>] = [:]

  func result(_ session: SessionID) async throws -> CourseAttemptResult {
    try await withCheckedThrowingContinuation { waiters[session] = $0 }
  }

  func wait(for session: SessionID) async {
    while waiters[session] == nil { await Task.yield() }
  }

  func resume(_ session: SessionID, _ result: CourseAttemptResult) {
    waiters.removeValue(forKey: session)?.resume(returning: result)
  }
}

private actor OpenLog {
  private(set) var ids: [SessionID] = []
  func record(_ id: SessionID) { ids.append(id) }
}

private actor AttemptBackend {
  private var lesson = CourseAttemptModelTests.detail(state: .inProgress, revision: 7)
  private var finishResult: Result<CourseAttemptResult, any Error> =
    .failure(ConnectionFailure.invalidResponse)
  private var retakeResult: Result<SessionID, any Error> =
    .failure(ConnectionFailure.invalidResponse)
  private var resultResult: Result<CourseAttemptResult, any Error> =
    .failure(ConnectionFailure.missing)
  private(set) var finishCalls: [(session: SessionID, revision: Int)] = []
  private(set) var retakeCalls: [SessionID] = []
  private(set) var resultCalls: [SessionID] = []

  nonisolated var transport: CoursesTransport {
    CoursesTransport(
      list: { .init() },
      page: { _ in CourseAttemptModelTests.page() },
      lesson: { _, _ in await self.lessonValue() },
      evidence: { _, _ in throw ConnectionFailure.missing },
      attempt: { _, _, _ in throw ConnectionFailure.invalidResponse },
      finish: { _, _, session, revision in try await self.finish(session, revision) },
      retake: { _, _, predecessor in try await self.retake(predecessor) },
      result: { _, _, session in try await self.result(session) }
    )
  }

  func setLesson(_ detail: CourseLessonDetail) { lesson = detail }
  func setFinish(_ result: Result<CourseAttemptResult, any Error>) { finishResult = result }
  func setRetake(_ result: Result<SessionID, any Error>) { retakeResult = result }
  func setResult(_ result: Result<CourseAttemptResult, any Error>) { resultResult = result }

  private func lessonValue() -> CourseLessonDetail { lesson }
  private func finish(_ session: SessionID, _ revision: Int) throws -> CourseAttemptResult {
    finishCalls.append((session, revision))
    return try finishResult.get()
  }
  private func retake(_ predecessor: SessionID) throws -> SessionID {
    retakeCalls.append(predecessor)
    return try retakeResult.get()
  }
  private func result(_ session: SessionID) throws -> CourseAttemptResult {
    resultCalls.append(session)
    return try resultResult.get()
  }
}

extension CourseAttemptModelTests {
  nonisolated fileprivate static let live = liveSession
  nonisolated fileprivate static let successor = successorSession

  nonisolated static func page() -> CoursePage {
    CoursePage(
      id: attemptCourse, goal: "Explain invariance.", builtAt: "2026-11-17T09:30:00.000Z",
      lessons: [.init(id: attemptLesson, number: "1.1", title: "Invariants", part: "part-1",
                      milestone: "m1", hasLab: false, failedCheck: false, state: .inProgress,
                      session: liveSession)],
      milestones: [], parts: [], recommended: attemptLesson, report: .init()
    )
  }

  nonisolated static func detail(
    id: String = attemptLesson, state: CourseLessonState = .inProgress,
    session: SessionID? = liveSession, revision: Int? = 7,
    results: [CourseAttemptSummary] = []
  ) -> CourseLessonDetail {
    .init(
      id: id, number: "1.1", title: .init(text: "Invariants", origin: .builder),
      goal: .init(text: "Explain invariance.", origin: .builder),
      milestone: .init(id: "m1", name: "Explain change", origin: .builder),
      part: .init(id: "part-1", name: "Foundations"),
      outcomes: [.init(text: "Explain an invariant.", origin: .builder),
                 .init(text: "Name the trade-off.", origin: .builder)],
      goodPerformance: nil, lab: .none(reason: "No lab."), buildsOn: [], references: [],
      failedCheck: nil, moved: nil, state: state, session: session, revision: revision,
      results: results
    )
  }

  nonisolated static func summary(
    session: SessionID = liveSession, state: CourseAttemptState = .finishedWithGaps
  ) -> CourseAttemptSummary {
    .init(session: session, attempt: 1, finishedAt: 1_795_000_000_000, state: state)
  }

  nonisolated static func result(
    session: SessionID = liveSession, state: CourseAttemptState = .finishedWithGaps
  ) -> CourseAttemptResult {
    .init(
      session: session, attempt: 1, finishedAt: 1_795_000_000_000, state: state,
      passMark: 0.9,
      outcomes: [
        .init(outcome: 1, text: "Explain an invariant.", status: .shown, reason: .shown,
              score: 0.95, window: [], excluded: []),
        .init(outcome: 2, text: "Name the trade-off.", status: .unresolved,
              reason: .unresolvedEvidence, score: nil, window: [], excluded: []),
      ],
      unattributed: [], status: .observed,
      tutorSummary: .init(text: "A saved diagnostic summary.", entryRef: "entry:1")
    )
  }
}
