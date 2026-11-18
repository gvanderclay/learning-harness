import Connection
import Foundation
import Testing
@testable import Session

private let modelCourse = CourseID("tides-5f3a9c21")

@MainActor
struct CourseEvidenceModelTests {

  @Test func evidenceLoadsForTheLessonThatWasAskedAbout() async throws {
    let backend = EvidenceBackend()
    await backend.setEvidence(Self.evidence(text: "Describe the two tidal bulges."))
    let model = CoursesModel(transport: backend.transport)
    await model.loadEvidence(course: modelCourse, lesson: "c1-l1")
    #expect(model.evidenceLesson == "c1-l1")
    #expect(model.evidence == .loaded(Self.evidence(text: "Describe the two tidal bulges.")))
    #expect(!model.evidenceLoading)
    #expect(await backend.evidenceLessons == ["tides-5f3a9c21/c1-l1"])
  }

  @Test func anAbsentAttemptIsNotAnError() async throws {
    let backend = EvidenceBackend()
    await backend.failEvidence(.missing)
    let model = CoursesModel(transport: backend.transport)
    await model.loadEvidence(course: modelCourse, lesson: "c1-l1")
    #expect(model.evidence == .absent, "An unstarted lesson has no attempt, not a failed read")
    #expect(model.evidenceLesson == "c1-l1")
  }

  @Test func aFailedReadKeepsTheLessonAndOffersARetry() async throws {
    let backend = EvidenceBackend()
    await backend.setLesson(Self.detail())
    let model = CoursesModel(transport: backend.transport)
    await model.loadLesson(course: modelCourse, lesson: "c1-l1")
    await backend.failEvidence(.unavailable("The backend is restarting."))
    await model.loadEvidence(course: modelCourse, lesson: "c1-l1")
    #expect(model.detail?.id == "c1-l1", "Unavailable evidence never removes the lesson")
    #expect(model.detailError == nil)
    #expect(model.evidence == .failed("The backend is restarting."))
    await backend.setEvidence(Self.evidence(text: "Describe the two tidal bulges."))
    await model.loadEvidence(course: modelCourse, lesson: "c1-l1")
    #expect(model.evidence == .loaded(Self.evidence(text: "Describe the two tidal bulges.")))
  }

  @Test func anUnexpectedFailureThatCannotSucceedStillOffersTheSameRetry() async throws {
    let backend = EvidenceBackend()
    await backend.failEvidence(.invalidResponse)
    let model = CoursesModel(transport: backend.transport)
    await model.loadEvidence(course: modelCourse, lesson: "c1-l1")
    guard case .failed(let message) = model.evidence else {
      Issue.record("Expected a failed evidence read")
      return
    }
    #expect(message == "This attempt's evidence could not be loaded. Retry to reconnect.")
  }

  @Test func switchingLessonsClearsTheEarlierEvidenceAtOnce() async throws {
    let gate = EvidenceGate()
    let model = CoursesModel(transport: .init(
      list: { .init() },
      page: { _ in throw ConnectionFailure.invalidResponse },
      lesson: { _, _ in throw ConnectionFailure.invalidResponse },
      evidence: { _, lesson in try await gate.evidence(lesson) },
      attempt: { _, _, _ in throw ConnectionFailure.invalidResponse }
    ))
    let first = Task { await model.loadEvidence(course: modelCourse, lesson: "c1-l1") }
    await gate.wait(for: "c1-l1")
    let second = Task { await model.loadEvidence(course: modelCourse, lesson: "c2-l1") }
    await gate.wait(for: "c2-l1")
    #expect(model.evidenceLesson == "c2-l1")
    #expect(model.evidence == nil, "The earlier lesson's evidence is gone while the new read runs")
    #expect(model.evidenceLoading)
    await gate.resume("c2-l1", Self.evidence(text: "Read a tide table."))
    await second.value
    #expect(model.evidence == .loaded(Self.evidence(text: "Read a tide table.")))
    await gate.resume("c1-l1", Self.evidence(text: "Describe the two tidal bulges."))
    await first.value
    #expect(model.evidence == .loaded(Self.evidence(text: "Read a tide table.")),
            "A stale response that finishes last never replaces the lesson on screen")
    #expect(model.evidenceLesson == "c2-l1")
    #expect(!model.evidenceLoading)
  }

  @Test func loadingLessonsAndTheCourseNeverReadEvidence() async throws {
    let backend = EvidenceBackend()
    await backend.setLesson(Self.detail())
    let model = CoursesModel(transport: backend.transport)
    await model.load()
    await model.loadPage(modelCourse)
    await model.loadLesson(course: modelCourse, lesson: "c1-l1")
    #expect(await backend.evidenceLessons.isEmpty,
            "Only a lesson's details page asks for its evidence; the course page never does")
    #expect(model.evidence == nil)
    #expect(model.evidenceLesson == nil)
  }
}

private actor EvidenceGate {
  private var waiters: [String: CheckedContinuation<CourseEvidence, any Error>] = [:]
  private(set) var requested: [String] = []

  func evidence(_ lesson: String) async throws -> CourseEvidence {
    requested.append(lesson)
    return try await withCheckedThrowingContinuation { waiters[lesson] = $0 }
  }

  func wait(for lesson: String) async {
    while waiters[lesson] == nil { await Task.yield() }
  }

  func resume(_ lesson: String, _ evidence: CourseEvidence) {
    waiters.removeValue(forKey: lesson)?.resume(returning: evidence)
  }
}

private actor EvidenceBackend {
  private var evidenceResult: Result<CourseEvidence, ConnectionFailure> = .failure(.missing)
  private var lessonResult: Result<CourseLessonDetail, ConnectionFailure> =
    .success(CourseEvidenceModelTests.detail())
  private(set) var evidenceLessons: [String] = []

  nonisolated var transport: CoursesTransport {
    CoursesTransport(
      list: { .init() },
      page: { _ in
        CoursePage(id: modelCourse, goal: "Understand tides",
                   builtAt: "2026-11-17T09:30:00.000Z", lessons: [], milestones: [],
                   parts: [], recommended: nil, report: .init())
      },
      lesson: { _, _ in try await self.lessonResult.get() },
      evidence: { course, lesson in try await self.evidence(course, lesson) },
      attempt: { _, _, _ in throw ConnectionFailure.invalidResponse }
    )
  }

  func setEvidence(_ evidence: CourseEvidence) { evidenceResult = .success(evidence) }
  func failEvidence(_ failure: ConnectionFailure) { evidenceResult = .failure(failure) }
  func setLesson(_ lesson: CourseLessonDetail) { lessonResult = .success(lesson) }

  private func evidence(_ course: CourseID, _ lesson: String) throws -> CourseEvidence {
    evidenceLessons.append("\(course.value)/\(lesson)")
    return try evidenceResult.get()
  }
}

extension CourseEvidenceModelTests {
  nonisolated fileprivate static func evidence(text: String) -> CourseEvidence {
    .init(
      status: .observed,
      passMark: 0.9,
      outcomes: [
        .init(outcome: 1, text: text, status: .notShown, reason: .noEligibleEvidence,
              score: nil, window: [], excluded: []),
      ],
      unattributed: []
    )
  }

  nonisolated fileprivate static func detail() -> CourseLessonDetail {
    .init(
      id: "c1-l1", number: "1.1",
      title: .init(text: "The Moon and the ocean", origin: .builder),
      goal: .init(text: "Explain the bulges.", origin: .builder),
      milestone: .init(id: "m1", name: "Explain the causes", origin: .builder),
      part: .init(id: "part-1", name: "The Moon"),
      outcomes: [.init(text: "Describe the two tidal bulges.", origin: .builder)],
      goodPerformance: nil,
      lab: .none(reason: "No safe measurement."),
      buildsOn: [], references: [], failedCheck: nil, moved: nil, state: .notStarted
    )
  }
}
