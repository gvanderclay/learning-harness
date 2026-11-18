import AppKit
import Connection
import SwiftUI
import Testing
@testable import Session

/// Offscreen captures of the real lesson page with outcome evidence, at the 1036 pt default
/// window and the 480 pt content minimum, in both appearances. They use synthetic,
/// subject-neutral fixtures; the running window and the faux course are not touched.
private let evidenceCourse = CourseID("tides-5f3a9c21")

@Suite(.serialized)
@MainActor
struct CourseEvidenceCaptureTests {
  nonisolated private static let lessonID = "c1-l1"
  nonisolated private static let session = SessionID("learning_" + String(
    repeating: "e",
    count: 32
  ))

  @Test(arguments: [1036.0, 480.0], [false, true])
  func evidenceStaysQuietUntilItIsOpened(width: CGFloat, dark: Bool) async throws {
    let evidence = Self.evidence()
    let model = Self.model { _, _ in evidence }
    try await capture(
      CourseLessonView(model: model, courseID: evidenceCourse, lessonID: Self.lessonID,
                       openLesson: { _ in }, back: {}),
      ready: { model.detail != nil && model.evidence != nil },
      name: "lesson-evidence-closed-\(Int(width))-\(dark ? "dark" : "light").png",
      dark: dark, width: width, height: 1400
    )
  }

  @Test(arguments: [1036.0, 480.0], [false, true])
  func openedEvidenceShowsCountedAnswersAndExclusions(width: CGFloat, dark: Bool) async throws {
    let evidence = Self.evidence()
    let model = Self.model { _, _ in evidence }
    try await capture(
      CourseLessonView(model: model, courseID: evidenceCourse, lessonID: Self.lessonID,
                       openLesson: { _ in }, back: {},
                       initiallyExpandedOutcomes: [1, 3],
                       delayLoading: { try await Task.sleep(for: $0) }),
      ready: { model.detail != nil && model.evidence != nil },
      name: "lesson-evidence-open-\(Int(width))-\(dark ? "dark" : "light").png",
      dark: dark, width: width, height: 3000
    )
  }

  @Test(arguments: [1036.0, 480.0], [false, true])
  func aLessonWithNoAttemptSaysSo(width: CGFloat, dark: Bool) async throws {
    let model = Self.model(state: .notStarted) { _, _ in
      Issue.record("A lesson without an attempt must not request formative evidence")
      throw ConnectionFailure.missing
    }
    try await capture(
      CourseLessonView(model: model, courseID: evidenceCourse, lessonID: Self.lessonID,
                       openLesson: { _ in }, back: {}),
      ready: { model.detail != nil },
      name: "lesson-evidence-none-\(Int(width))-\(dark ? "dark" : "light").png",
      dark: dark, width: width, height: 1200
    )
  }

  @Test(arguments: [1036.0, 480.0], [false, true])
  func anEarlierUnscoredAttemptSaysItIsNotScored(width: CGFloat, dark: Bool) async throws {
    let legacy = Self.legacy()
    let model = Self.model { _, _ in legacy }
    try await capture(
      CourseLessonView(model: model, courseID: evidenceCourse, lessonID: Self.lessonID,
                       openLesson: { _ in }, back: {}),
      ready: { model.detail != nil && model.evidence != nil },
      name: "lesson-evidence-legacy-\(Int(width))-\(dark ? "dark" : "light").png",
      dark: dark, width: width, height: 1200
    )
  }

  @Test(arguments: [1036.0, 480.0], [false, true])
  func unavailableEvidenceKeepsTheLessonAndOffersRetry(width: CGFloat, dark: Bool) async throws {
    let model = Self.model { _, _ in
      throw ConnectionFailure.unavailable("The backend is restarting.")
    }
    try await capture(
      CourseLessonView(model: model, courseID: evidenceCourse, lessonID: Self.lessonID,
                       openLesson: { _ in }, back: {}),
      ready: { model.detail != nil && model.evidence != nil },
      name: "lesson-evidence-failed-\(Int(width))-\(dark ? "dark" : "light").png",
      dark: dark, width: width, height: 1200
    )
  }

  /// Three hundred exclusions and an unbroken answer token: the narrow column wraps rather than
  /// clipping the page sideways.
  @Test(arguments: [1036.0, 480.0])
  func aVeryLongExcludedListDoesNotBreakTheLayout(width: CGFloat) async throws {
    let long = Self.longEvidence()
    let model = Self.model { _, _ in long }
    try await capture(
      CourseLessonView(model: model, courseID: evidenceCourse, lessonID: Self.lessonID,
                       openLesson: { _ in }, back: {},
                       initiallyExpandedOutcomes: [1],
                       delayLoading: { try await Task.sleep(for: $0) }),
      ready: { model.detail != nil && model.evidence != nil },
      name: "lesson-evidence-long-\(Int(width)).png",
      dark: false, width: width, height: 2400
    )
  }

  /// The course page lists lessons without reading each lesson's attempt: one details read is
  /// the only evidence request.
  @Test func theCoursePageNeverReadsLessonEvidence() async throws {
    let calls = EvidenceCalls()
    let page = Self.page()
    let model = CoursesModel(transport: .init(
      list: { .init() },
      page: { _ in page },
      lesson: { _, _ in Self.detail() },
      evidence: { course, lesson in
        await calls.record(course, lesson)
        throw ConnectionFailure.missing
      },
      attempt: { _, _, _ in throw ConnectionFailure.invalidResponse }
    ))
    let window = NSWindow(
      contentRect: NSRect(x: 0, y: 0, width: 1036, height: 900),
      styleMask: [.titled, .resizable], backing: .buffered, defer: false
    )
    window.isReleasedWhenClosed = false
    let host = NSHostingView(rootView: CoursePageView(model: model, courseID: page.id) { _ in })
    window.contentView = host
    host.frame = NSRect(x: 0, y: 0, width: 1036, height: 900)
    for _ in 0..<300 {
      host.layoutSubtreeIfNeeded()
      if model.page != nil { break }
      try await Task.sleep(for: .milliseconds(10))
    }
    try await Task.sleep(for: .milliseconds(150))
    #expect(model.page != nil)
    #expect(await calls.lessons.isEmpty)
    window.contentView = nil
    window.close()
  }

  private static func model(
    state: CourseLessonState = .inProgress,
    evidence: @escaping @Sendable (CourseID, String) async throws -> CourseEvidence
  ) -> CoursesModel {
    CoursesModel(transport: .init(
      list: { .init() },
      page: { _ in page() },
      lesson: { _, _ in detail(state: state) },
      evidence: evidence,
      attempt: { _, _, _ in throw ConnectionFailure.invalidResponse }
    ))
  }

  nonisolated private static func page() -> CoursePage {
    CoursePage(
      id: evidenceCourse, goal: "Understand how tides work",
      builtAt: "2026-11-17T09:30:00.000Z",
      lessons: [
        .init(id: lessonID, number: "1.1", title: "The Moon and the ocean", part: "part-1",
              milestone: "m1", hasLab: true, failedCheck: false, state: .inProgress),
        .init(id: "c1-l2", number: "1.2", title: "Spring and neap tides", part: "part-1",
              milestone: "m1", hasLab: true, failedCheck: false, state: .notStarted),
      ],
      milestones: [
        .init(id: "m1", name: "Explain the causes",
              sentences: ["Explain how the Moon's gravity raises two tidal bulges."],
              lessons: [lessonID, "c1-l2"]),
      ],
      parts: [.init(id: "part-1", name: "Foundations")],
      recommended: lessonID,
      report: .init(sources: 1)
    )
  }

  nonisolated private static func detail(
    state: CourseLessonState = .inProgress
  ) -> CourseLessonDetail {
    CourseLessonDetail(
      id: lessonID, number: "1.1",
      title: .init(text: "The Moon and the ocean", origin: .builder),
      goal: .init(text: "Explain how the Moon raises two tidal bulges.", origin: .builder),
      milestone: .init(id: "m1", name: "Explain the causes", origin: .builder),
      part: .init(id: "part-1", name: "Foundations"),
      outcomes: [
        .init(text: "Describe the two tidal bulges.", origin: .builder),
        .init(text: "Name the force that raises them.", origin: .builder),
        .init(text: "Explain why one bulge faces away from the Moon.", origin: .builder),
      ],
      goodPerformance: .init(
        sentence: "Explain how the Moon's gravity raises two tidal bulges.",
        text: "You can point to both bulges and name gravity."
      ),
      lab: .none(reason: "No safe measurement."),
      buildsOn: [], references: ["notes/foundations.md — lines 1–40"],
      failedCheck: nil, moved: nil, state: state, session: state == .inProgress ? session : nil,
      claimAvailable: state == .notStarted
    )
  }

  nonisolated private static func evidence() -> CourseEvidence {
    CourseEvidence(
      status: .observed,
      passMark: 0.9,
      outcomes: [
        CourseEvidenceOutcome(
          outcome: 1, text: "Describe the two tidal bulges.", status: .shown, reason: .shown,
          score: 0.95,
          window: [
            answer("own-words:bulges", 1794907860000, correct: true, format: .ownWords,
                   phase: .probe, question: "In your own words, what raises the two tidal bulges?",
                   response: [
                     "The Moon's gravity pulls the ocean into two bulges, one facing the Moon and one on the opposite side."
                   ]),
            answer("choice:positions", 1794907920000, correct: true, format: .choice,
                   phase: .teach, question: "Where is the second bulge?",
                   response: ["On the opposite side from the Moon"]),
            answer("own-words:away", 1794907980000, correct: true, format: .ownWords,
                   phase: .teach,
                   question: "Why does the far side also bulge?",
                   response: ["The Moon pulls the Earth away from the far-side water."]),
          ],
          excluded: [
            excluded("answer:hinted", 1794908040000, .hinted),
            excluded("answer:pending", 1794908100000, .judgmentMissing),
          ]
        ),
        CourseEvidenceOutcome(
          outcome: 2, text: "Name the force that raises them.", status: .notShown,
          reason: .belowPassMark, score: 0.67,
          window: [
            answer("choice:force-1", 1794907860000, correct: true, format: .choice,
                   phase: .probe, question: "Which force raises the bulges?",
                   response: ["The Moon's gravity"]),
            answer("choice:force-2", 1794907920000, correct: false, format: .choice,
                   phase: .teach, question: "Which force dominates the far-side bulge?",
                   response: ["The Sun's gravity"]),
            answer("choice:force-3", 1794907980000, correct: true, format: .choice,
                   phase: .teach, question: "What keeps the water on the far side?",
                   response: ["Inertia"]),
          ],
          excluded: []
        ),
        CourseEvidenceOutcome(
          outcome: 3, text: "Explain why one bulge faces away from the Moon.",
          status: .unresolved, reason: .ownWordsWindowPolicy, score: 0.9,
          window: [
            answer("choice:away-1", 1794907860000, correct: true, format: .choice,
                   phase: .probe, question: "Is the far-side bulge real?",
                   response: ["Yes, the ocean bulges on both sides"]),
            answer("choice:away-2", 1794907920000, correct: true, format: .choice,
                   phase: .teach, question: "What does the far-side bulge follow?",
                   response: ["The Earth-Moon centre of mass"]),
          ],
          excluded: [excluded("answer:uncertain", 1794908040000, .gradeUncertain)]
        ),
      ],
      unattributed: [
        excluded("answer:prediction", 1794907860000, .prediction),
        excluded("answer:prerequisite", 1794907920000, .notAnOutcomeCheck),
      ],
      session: session
    )
  }

  nonisolated private static func legacy() -> CourseEvidence {
    CourseEvidence(status: .unscoredLegacy, passMark: 0.9, outcomes: [],
                   unattributed: [], session: session)
  }

  nonisolated private static func longEvidence() -> CourseEvidence {
    let token = String(repeating: "tide", count: 600)
    let rows = (0..<300).map { index in
      excluded("answer:long-\(index)", 1794907860000 + Double(index), .hinted)
    }
    return CourseEvidence(
      status: .observed, passMark: 0.9,
      outcomes: [
        CourseEvidenceOutcome(
          outcome: 1, text: "Describe the two tidal bulges.", status: .shown, reason: .shown,
          score: 1,
          window: [
            answer("own-words:long", 1794907860000, correct: true, format: .ownWords,
                   phase: .probe, question: token, response: [token]),
          ],
          excluded: rows
        ),
        CourseEvidenceOutcome(
          outcome: 2, text: "Name the force that raises them.", status: .notShown,
          reason: .noEligibleEvidence, score: nil, window: [], excluded: []
        ),
        CourseEvidenceOutcome(
          outcome: 3, text: "Explain why one bulge faces away from the Moon.",
          status: .notShown, reason: .noEligibleEvidence, score: nil, window: [], excluded: []
        ),
      ],
      unattributed: [], session: session
    )
  }

  nonisolated private static func answer(
    _ ref: String, _ at: Double, correct: Bool, format: CourseEvidenceFormat,
    phase: CourseEvidencePhase, question: String, response: [String]
  ) -> CourseEvidenceAnswer {
    CourseEvidenceAnswer(
      answerRef: ref, questionId: "q-\(ref)", answeredAt: at, correct: correct,
      format: format, phase: phase, question: question, questionDetails: nil,
      response: response
    )
  }

  nonisolated private static func excluded(
    _ ref: String, _ at: Double, _ reason: CourseEvidenceExclusion
  ) -> CourseEvidenceExcluded {
    CourseEvidenceExcluded(
      answerRef: ref, questionId: "q-\(ref)", answeredAt: at, reason: reason
    )
  }

  private func capture(
    _ view: some View, ready: @escaping () -> Bool, name: String,
    dark: Bool, width: CGFloat, height: CGFloat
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

private actor EvidenceCalls {
  private(set) var lessons: [String] = []

  func record(_ course: CourseID, _ lesson: String) {
    lessons.append("\(course.value)/\(lesson)")
  }
}
