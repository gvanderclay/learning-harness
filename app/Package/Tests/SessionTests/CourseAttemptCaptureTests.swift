import AppKit
import Connection
import SwiftUI
import Testing
@testable import Session

/// Offscreen captures of the production finish and result surfaces at the 1036 pt default
/// window and the 480 pt content minimum, in both appearances. The injected transport keeps
/// the course and every result subject-neutral and disposable; no real attempt is touched.
private let attemptCaptureCourse = CourseID("tides-5f3a9c21")
private let attemptCaptureLesson = "c1-l1"
private let attemptCaptureSession = SessionID("learning_" + String(repeating: "a", count: 32))
private let attemptCaptureOlder = SessionID("learning_" + String(repeating: "b", count: 32))

private actor CaptureLessonSwitch {
  private var detail: CourseLessonDetail
  init(_ detail: CourseLessonDetail) { self.detail = detail }
  func current() -> CourseLessonDetail { detail }
  func set(_ detail: CourseLessonDetail) { self.detail = detail }
}

@Suite(.serialized)
@MainActor
struct CourseAttemptCaptureTests {
  @Test(arguments: [1036.0, 480.0], [false, true])
  func aLiveAttemptOffersFinishBesideCarryOn(width: CGFloat, dark: Bool) async throws {
    let detail = Self.detail(state: .inProgress, results: [])
    let model = Self.model(detail: detail, evidence: Self.evidence())
    try await capture(
      CourseLessonView(model: model, courseID: attemptCaptureCourse, lessonID: detail.id,
                       openLesson: { _ in }, startLesson: { _, _ in }, takeAgain: { _, _ in },
                       back: {}),
      ready: { model.detail != nil && model.evidence != nil },
      name: "lesson-finish-live-\(Int(width))-\(dark ? "dark" : "light").png",
      dark: dark, width: width, height: 1500
    )
  }

  @Test
  func aFinishConflictThatReloadsIntoAResultReadsItWithoutASpinner() async throws {
    let live = Self.detail(state: .inProgress, results: [])
    let terminal = Self.detail(
      state: .finishedWithGaps, results: [Self.summary(attemptCaptureSession, .finishedWithGaps)]
    )
    let result = Self.result(
      session: attemptCaptureSession, state: .finishedWithGaps,
      outcomes: [
        Self.outcome(1, "Explain an invariant.", .shown, .shown, score: 0.95),
        Self.outcome(2, "Name one trade-off.", .notShown, .belowPassMark, score: 0.67),
      ]
    )
    let lesson = CaptureLessonSwitch(live)
    let model = CoursesModel(transport: .init(
      list: { .init() }, page: { _ in Self.page() },
      lesson: { _, _ in await lesson.current() },
      evidence: { _, _ in throw ConnectionFailure.missing },
      attempt: { _, _, _ in throw ConnectionFailure.invalidResponse },
      finish: { _, _, _, _ in
        throw CourseAttemptConflict(
          code: .finishedAttempt, message: "This attempt is already finished."
        )
      },
      result: { _, _, _ in result }
    ))
    try await capture(
      CourseLessonView(model: model, courseID: attemptCaptureCourse, lessonID: live.id,
                       openLesson: { _ in }, startLesson: { _, _ in }, takeAgain: { _, _ in },
                       back: {}),
      ready: {
        model.detail?.state == .inProgress || model.result(for: attemptCaptureSession) != nil
      },
      afterReady: {
        await lesson.set(terminal)
        await model.finish(attemptCaptureLesson, course: attemptCaptureCourse,
                           session: attemptCaptureSession, expectedRevision: 12)
        for _ in 0..<400 {
          if model.result(for: attemptCaptureSession) != nil { break }
          try await Task.sleep(for: .milliseconds(10))
        }
      },
      name: "lesson-finish-conflict-1036.png",
      dark: false, width: 1036, height: 2200
    )
    #expect(model.detail?.state == .finishedWithGaps)
    #expect(model.result(for: attemptCaptureSession) == result)
    #expect(model.finishFailure?.message == "This attempt is already finished.")
  }

  @Test(arguments: [1036.0, 480.0], [false, true])
  func aDatedDoneResultUsesItsOwnOutcomeTexts(width: CGFloat, dark: Bool) async throws {
    let detail = Self.detail(
      state: .done, results: [Self.summary(attemptCaptureSession, .done)]
    )
    let result = Self.result(
      session: attemptCaptureSession, state: .done,
      outcomes: [
        Self.outcome(1, "Explain an invariant.", .shown, .shown, score: 0.95),
        Self.outcome(2, "Name one trade-off.", .shown, .shown, score: 0.9),
      ]
    )
    let model = Self.model(detail: detail, result: result)
    try await capture(
      CourseLessonView(model: model, courseID: attemptCaptureCourse, lessonID: detail.id,
                       openLesson: { _ in }, startLesson: { _, _ in }, takeAgain: { _, _ in },
                       back: {}),
      ready: { model.detail != nil && model.result(for: attemptCaptureSession) != nil },
      name: "lesson-result-done-\(Int(width))-\(dark ? "dark" : "light").png",
      dark: dark, width: width, height: 1800
    )
  }

  @Test(arguments: [1036.0, 480.0], [false, true])
  func needsReviewCanCoexistWithADatedDoneResult(width: CGFloat, dark: Bool) async throws {
    let detail = Self.detail(
      state: .needsReview,
      results: [Self.summary(attemptCaptureSession, .done),
                Self.summary(attemptCaptureOlder, .finishedWithGaps, attempt: 1,
                             finishedAt: 1_794_000_000_000)]
    )
    let result = Self.result(
      session: attemptCaptureSession, state: .done,
      outcomes: [Self.outcome(1, "Explain an invariant.", .shown, .shown, score: 0.95)]
    )
    let model = Self.model(detail: detail, result: result)
    try await capture(
      CourseLessonView(model: model, courseID: attemptCaptureCourse, lessonID: detail.id,
                       openLesson: { _ in }, back: {}),
      ready: {
        model.detail?.state == .needsReview && model.result(for: attemptCaptureSession) == result },
      name: "lesson-needs-review-\(Int(width))-\(dark ? "dark" : "light").png",
      dark: dark, width: width, height: 960
    )
    #expect(model.detail?.currentResultSession == attemptCaptureSession)
    #expect(model.detail?.standing == .needsReview)
    #expect(model.result(for: attemptCaptureSession)?.state == .done)
    #expect(
      model.result(for: attemptCaptureOlder) == nil,
      "Older results load on disclosure, not eagerly"
    )
    #expect(model.evidence == nil, "A terminal projection must not fetch formative evidence")
  }

  @Test(arguments: [1036.0, 480.0], [false, true])
  func aFinishedWithGapsResultShowsItsMissingOutcomes(width: CGFloat, dark: Bool) async throws {
    let detail = Self.detail(
      state: .finishedWithGaps, results: [Self.summary(attemptCaptureSession, .finishedWithGaps)]
    )
    let result = Self.result(
      session: attemptCaptureSession, state: .finishedWithGaps,
      outcomes: [
        Self.outcome(1, "Explain an invariant.", .shown, .shown, score: 0.95, window: [
          Self.answer("answer:invariant", "State the invariant.", "The value never changes.")
        ]),
        Self.outcome(2, "Name one trade-off.", .notShown, .belowPassMark, score: 0.67),
        Self.outcome(3, "Describe when it fails.", .unresolved, .unresolvedEvidence),
      ],
      tutorSummary: .init(
        text: "Your opening answers located the invariant but left the failure case open.",
        entryRef: "entry:1"
      ),
      taught: [.init(
        text: "Start by looking at what the update rule preserves.",
        entryRef: "entry:2"
      )]
    )
    let model = Self.model(detail: detail, result: result)
    try await capture(
      CourseLessonView(model: model, courseID: attemptCaptureCourse, lessonID: detail.id,
                       openLesson: { _ in }, startLesson: { _, _ in }, takeAgain: { _, _ in },
                       back: {}),
      ready: { model.detail != nil && model.result(for: attemptCaptureSession) != nil },
      name: "lesson-result-gaps-\(Int(width))-\(dark ? "dark" : "light").png",
      dark: dark, width: width, height: 2600
    )
  }

  @Test(arguments: [1036.0, 480.0], [false, true])
  func openedGapEvidenceShowsTheCountedAnswerAndReason(width: CGFloat, dark: Bool) async throws {
    let result = Self.result(
      session: attemptCaptureSession, state: .finishedWithGaps,
      outcomes: [
        Self.outcome(1, "Explain an invariant.", .shown, .shown, score: 0.95, window: [
          Self.answer("answer:invariant", "State the invariant.", "The value never changes.")
        ]),
        Self.outcome(2, "Name one trade-off.", .notShown, .belowPassMark, score: 0.67, window: [
          Self.answer("answer:tradeoff", "Which trade-off did you choose?",
                      "I traded memory for a simpler update.")
        ]),
        Self.outcome(3, "Describe when it fails.", .unresolved, .unresolvedEvidence),
      ]
    )
    try await capture(
      CourseAttemptResultView(result: result, initiallyExpandedOutcomes: [2])
        .padding(28)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .background(Color(nsColor: .textBackgroundColor)),
      ready: { true },
      name: "result-gap-open-\(Int(width))-\(dark ? "dark" : "light").png",
      dark: dark, width: width, height: 2200
    )
  }

  @Test(arguments: [1036.0, 480.0])
  func aRebuiltNotStartedLessonStillListsItsOlderDatedResult(width: CGFloat) async throws {
    let old = Self.summary(attemptCaptureOlder, .done, attempt: 1)
    let detail = Self.detail(state: .notStarted, results: [old], session: nil)
    let oldResult = Self.result(
      session: attemptCaptureOlder, state: .done,
      outcomes: [Self.outcome(1, "Explain the older invariant.", .shown, .shown, score: 0.95)]
    )
    let model = Self.model(detail: detail, result: oldResult)
    try await capture(
      CourseLessonView(model: model, courseID: attemptCaptureCourse, lessonID: detail.id,
                       openLesson: { _ in }, startLesson: { _, _ in }, takeAgain: { _, _ in },
                       back: {}),
      ready: { model.detail != nil },
      name: "lesson-past-after-rebuild-\(Int(width)).png",
      dark: false, width: width, height: 1600
    )
  }

  @Test
  func twoBuildChainsKeepBothAttemptOneRowsDistinct() async throws {
    let first = Self.summary(attemptCaptureSession, .done, attempt: 1,
                             finishedAt: 1_795_000_000_000)
    let second = Self.summary(attemptCaptureOlder, .finishedWithGaps, attempt: 1,
                              finishedAt: 1_794_000_000_000)
    let detail = Self.detail(state: .notStarted, results: [first, second], session: nil)
    let model = Self.model(detail: detail, result: nil)
    try await capture(
      CourseLessonView(model: model, courseID: attemptCaptureCourse, lessonID: detail.id,
                       openLesson: { _ in }, startLesson: { _, _ in }, takeAgain: { _, _ in },
                       back: {}),
      ready: { model.detail?.results.count == 2 },
      name: "lesson-past-two-chains-1036.png",
      dark: false, width: 1036, height: 1600
    )
    #expect(model.detail?.results.map(\.session) == [attemptCaptureSession, attemptCaptureOlder])
  }

  @Test(arguments: [1036.0, 480.0])
  func olderResultsAreListedSeparatelyWithoutTakeAgainRows(width: CGFloat) async throws {
    let detail = Self.detail(
      state: .finishedWithGaps,
      results: [
        Self.summary(attemptCaptureSession, .finishedWithGaps),
        Self.summary(attemptCaptureOlder, .done, attempt: 1, finishedAt: 1_794_000_000_000),
      ]
    )
    let result = Self.result(
      session: attemptCaptureSession, state: .finishedWithGaps,
      outcomes: [
        Self.outcome(1, "Explain an invariant.", .shown, .shown, score: 0.95),
        Self.outcome(2, "Name one trade-off.", .notShown, .noEligibleEvidence),
      ]
    )
    let model = Self.model(detail: detail, result: result)
    try await capture(
      CourseLessonView(model: model, courseID: attemptCaptureCourse, lessonID: detail.id,
                       openLesson: { _ in }, startLesson: { _, _ in }, takeAgain: { _, _ in },
                       back: {}),
      ready: { model.detail != nil && model.result(for: attemptCaptureSession) != nil },
      name: "lesson-result-past-\(Int(width)).png",
      dark: false, width: width, height: 2000
    )
  }

  @Test(arguments: [1036.0, 480.0])
  func aFinishedRecommendedLessonOpensItsResultInsteadOfStarting(width: CGFloat) async throws {
    let page = Self.terminalPage()
    let model = CoursesModel(transport: .init(
      list: { .init() }, page: { _ in page },
      lesson: { _, _ in Self.detail(state: .done, results: []) },
      evidence: { _, _ in throw ConnectionFailure.missing },
      attempt: { _, _, _ in throw ConnectionFailure.invalidResponse }
    ))
    try await capture(
      CoursePageView(model: model, courseID: page.id) { _ in },
      ready: { model.page != nil },
      name: "course-page-result-link-\(Int(width)).png",
      dark: false, width: width, height: 1200
    )
  }

  @Test(arguments: [1036.0, 480.0], [false, true])
  func theCoursePageMarksDoneAndFinishedWithGaps(width: CGFloat, dark: Bool) async throws {
    let page = Self.page()
    let model = CoursesModel(transport: .init(
      list: { .init() }, page: { _ in page },
      lesson: { _, _ in Self.detail(state: .inProgress, results: []) },
      evidence: { _, _ in throw ConnectionFailure.missing },
      attempt: { _, _, _ in throw ConnectionFailure.invalidResponse }
    ))
    try await capture(
      CoursePageView(model: model, courseID: page.id) { _ in },
      ready: { model.page != nil },
      name: "course-page-finished-\(Int(width))-\(dark ? "dark" : "light").png",
      dark: dark, width: width, height: 1600
    )
  }

  private static func model(
    detail: CourseLessonDetail, result: CourseAttemptResult? = nil,
    evidence: CourseEvidence? = nil
  ) -> CoursesModel {
    CoursesModel(transport: .init(
      list: { .init() },
      page: { _ in page() },
      lesson: { _, _ in detail },
      evidence: { _, _ in
        if let evidence { return evidence }
        throw ConnectionFailure.missing
      },
      attempt: { _, _, _ in throw ConnectionFailure.invalidResponse },
      finish: { _, _, _, _ in
        guard let result else { throw ConnectionFailure.invalidResponse }
        return result
      },
      retake: { _, _, _ in attemptCaptureOlder },
      result: { _, _, session in
        guard let result, session == result.session else {
          throw ConnectionFailure.missing
        }
        return result
      }
    ))
  }

  nonisolated private static func page() -> CoursePage {
    CoursePage(
      id: attemptCaptureCourse, goal: "Understand how systems stay correct",
      builtAt: "2026-11-17T09:30:00.000Z",
      lessons: [
        .init(id: "c1-l1", number: "1.1", title: "Invariants", part: "part-1",
              milestone: "m1", hasLab: false, failedCheck: false, state: .inProgress,
              session: attemptCaptureSession),
        .init(id: "c1-l2", number: "1.2", title: "Threading a change", part: "part-1",
              milestone: "m1", hasLab: false, failedCheck: false, state: .done),
        .init(id: "c2-l1", number: "2.1", title: "When an invariant breaks", part: "part-2",
              milestone: "m2", hasLab: false, failedCheck: false, state: .finishedWithGaps),
      ],
      milestones: [
        .init(id: "m1", name: "Keep it true", sentences: ["State and preserve an invariant."],
              lessons: ["c1-l1", "c1-l2"]),
        .init(id: "m2", name: "Name the limits", sentences: ["Explain when it fails."],
              lessons: ["c2-l1"]),
      ],
      parts: [.init(id: "part-1", name: "Foundations"), .init(id: "part-2", name: "Limits")],
      recommended: "c1-l1", report: .init(sources: 1)
    )
  }

  nonisolated private static func terminalPage() -> CoursePage {
    let page = page()
    return CoursePage(
      id: page.id, goal: page.goal, builtAt: page.builtAt, lessons: page.lessons,
      milestones: page.milestones, parts: page.parts, recommended: "c1-l2", report: page.report
    )
  }

  nonisolated private static func detail(
    state: CourseLessonState, results: [CourseAttemptSummary],
    session: SessionID? = attemptCaptureSession, revision: Int? = nil
  ) -> CourseLessonDetail {
    let revision: Int? = revision ?? (state == .inProgress ? 12 : nil)
    return CourseLessonDetail(
      id: attemptCaptureLesson, number: "1.1",
      title: .init(text: "Invariants", origin: .builder),
      goal: .init(text: "Explain and preserve one invariant.", origin: .builder),
      milestone: .init(id: "m1", name: "Keep it true", origin: .builder),
      part: .init(id: "part-1", name: "Foundations"),
      outcomes: [
        .init(text: "Explain an invariant.", origin: .builder),
        .init(text: "Name one trade-off.", origin: .builder),
        .init(text: "Describe when it fails.", origin: .builder),
      ],
      goodPerformance: .init(
        sentence: "State and preserve an invariant.",
        text: "You can name the invariant and the change that keeps it true."
      ),
      lab: .none(reason: "No safe measurement."), buildsOn: [], references: [],
      failedCheck: nil, moved: nil, state: state, session: session,
      revision: revision, results: results
    )
  }

  nonisolated private static func evidence() -> CourseEvidence {
    CourseEvidence(
      status: .observed, passMark: 0.9,
      outcomes: [
        .init(outcome: 1, text: "Explain an invariant.", status: .shown, reason: .shown,
              score: 0.95, window: [], excluded: []),
        .init(outcome: 2, text: "Name one trade-off.", status: .notShown,
              reason: .belowPassMark, score: 0.67, window: [], excluded: []),
        .init(outcome: 3, text: "Describe when it fails.", status: .unresolved,
              reason: .unresolvedEvidence, score: nil, window: [], excluded: []),
      ],
      unattributed: [], session: attemptCaptureSession, revision: 12
    )
  }

  nonisolated private static func summary(
    _ session: SessionID, _ state: CourseAttemptState,
    attempt: Int = 2, finishedAt: Double = 1_795_000_000_000
  ) -> CourseAttemptSummary {
    .init(session: session, attempt: attempt, finishedAt: finishedAt, state: state)
  }

  nonisolated private static func result(
    session: SessionID, state: CourseAttemptState, outcomes: [CourseEvidenceOutcome],
    tutorSummary: CourseResultNote? = nil, taught: [CourseResultNote] = []
  ) -> CourseAttemptResult {
    .init(
      session: session, attempt: 2, finishedAt: 1_795_000_000_000, state: state,
      passMark: 0.9, outcomes: outcomes, unattributed: [], status: .observed,
      tutorSummary: tutorSummary, taught: taught
    )
  }

  nonisolated private static func outcome(
    _ number: Int, _ text: String, _ status: CourseOutcomeStatus, _ reason: CourseOutcomeReason,
    score: Double? = nil, window: [CourseEvidenceAnswer] = []
  ) -> CourseEvidenceOutcome {
    .init(outcome: number, text: text, status: status, reason: reason, score: score,
          window: window, excluded: [])
  }

  nonisolated private static func answer(
    _ ref: String, _ question: String, _ response: String
  ) -> CourseEvidenceAnswer {
    .init(answerRef: ref, questionId: "q-\(ref)", answeredAt: 1_794_900_000_000,
          correct: true, format: .ownWords, phase: .probe, question: question,
          questionDetails: nil, response: [response])
  }

  private func capture(
    _ view: some View, ready: @escaping () -> Bool,
    afterReady: @MainActor () async throws -> Void = {},
    name: String, dark: Bool, width: CGFloat, height: CGFloat
  ) async throws {
    let window = NSWindow(
      contentRect: NSRect(x: 0, y: 0, width: width, height: height),
      styleMask: [.titled, .resizable], backing: .buffered, defer: false
    )
    window.isReleasedWhenClosed = false
    window.appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
    let host = NSHostingView(rootView: view)
    window.contentView = host
    host.frame = NSRect(x: 0, y: 0, width: width, height: height)
    host.layoutSubtreeIfNeeded()
    for _ in 0..<400 {
      host.layoutSubtreeIfNeeded()
      if ready() { break }
      try await Task.sleep(for: .milliseconds(10))
    }
    try await afterReady()
    try await Task.sleep(for: .milliseconds(150))
    host.layoutSubtreeIfNeeded()
    #expect(ready())
    let bitmap = try #require(host.bitmapImageRepForCachingDisplay(in: host.bounds))
    host.cacheDisplay(in: host.bounds, to: bitmap)
    let png = try #require(bitmap.representation(using: .png, properties: [:]))
    let directory = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
      .appendingPathComponent("../../../../.scratch/tmp/ui-validation", isDirectory: true)
      .standardizedFileURL
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    try png.write(to: directory.appendingPathComponent(name))
    #expect(host.bounds.width == width)
    #expect(!window.isVisible && !window.isKeyWindow)
    window.close()
  }
}
